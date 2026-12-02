const { z } = require("zod");
const { prisma } = require("../Prisma/Db");
const { authenticate } = require("../middleware/authMiddleware");
const { dayStartBD } = require("../lib/quota");

const ENTRY_POINTS = 100;
const FREE_AD_PLAYS_PER_DAY = 2;
const REWARDS = {
  head_tail: 2,
  dice: 6,
  higher_lower: 2,
  color_pick: 4,
  find_ball: 4,
  rock_paper_scissors: 4,
};
const GAMES = Object.keys(REWARDS);
const labels = {
  head_tail: "Head or Tail",
  dice: "Roll the Dice",
  higher_lower: "Higher or Lower",
  color_pick: "Color Pick",
  find_ball: "Find the Ball",
  rock_paper_scissors: "Rock Paper Scissors",
};
const VALID_CHOICES = {
  head_tail: ["heads", "tails"],
  dice: ["1", "2", "3", "4", "5", "6"],
  higher_lower: ["higher", "lower", "same"],
  color_pick: ["red", "black"],
  find_ball: ["1", "2", "3"],
  rock_paper_scissors: ["rock", "paper", "scissors"],
};

class ApiError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const startBody = z.object({
  game: z.enum(GAMES),
  mode: z.enum(["paid", "ad"]),
});
const finishBody = z.object({
  roundId: z.number().int().positive(),
  choice: z.string().min(1).max(30),
});

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0; // move to the next number (was missing: every call gave the same value)
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, n) => Math.floor(r() * n);
const cardName = (n) => String(n); // cards are numbers 1-13 only, never letters

async function getInfo(db, userId) {
  const since = dayStartBD();
  const [user, freeUsed, paidToday] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { points: true, tokens: true } }),
    db.gameRound.count({
      where: { userId, startedAt: { gte: since }, points: 0, status: { startsWith: "MG_" } },
    }),
    db.gameRound.count({
      where: { userId, startedAt: { gte: since }, points: { gt: 0 }, status: { startsWith: "MG_" } },
    }),
  ]);
  return {
    points: user.points,
    tokens: user.tokens,
    entryFee: ENTRY_POINTS,
    freeAdPlaysPerDay: FREE_AD_PLAYS_PER_DAY,
    freeAdPlaysUsed: freeUsed,
    freeAdPlaysLeft: Math.max(0, FREE_AD_PLAYS_PER_DAY - freeUsed),
    paidGamesToday: paidToday,
    rewards: REWARDS,
    games: labels,
    adProviderConfigured: false,
  };
}

async function miniGamesRoutes(app) {
  app.addHook("preHandler", authenticate);

  app.get("/info", async (req) => getInfo(prisma, req.user.uid));

  app.post("/start", async (req, reply) => {
    const parsed = startBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "bad_request" });
    const { game, mode } = parsed.data;
    if (mode === "ad") {
      return reply.code(503).send({ error: "ad_provider_not_configured" });
    }

    try {
      const round = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.user.uid} FOR UPDATE`;
        const user = await tx.user.findUnique({
          where: { id: req.user.uid },
          select: { points: true },
        });
        if (user.points < ENTRY_POINTS) {
          throw new ApiError(402, "insufficient_points", { need: ENTRY_POINTS, have: user.points });
        }

        await tx.gameRound.updateMany({
          where: { userId: req.user.uid, status: { startsWith: "MG_OPEN|" } },
          data: { status: "MG_EXPIRED" },
        });

        const seed = Math.floor(Math.random() * 2147483647);
        const status = game === "higher_lower"
          ? `MG_OPEN|${game}|${1 + pick(rng(seed), 13)}`
          : `MG_OPEN|${game}`;
        const updated = await tx.user.update({
          where: { id: req.user.uid },
          data: { points: { decrement: ENTRY_POINTS } },
          select: { points: true },
        });
        const created = await tx.gameRound.create({
          data: { userId: req.user.uid, seed, status, points: ENTRY_POINTS },
        });
        await tx.transaction.create({
          data: {
            userId: req.user.uid,
            type: "GAME",
            currency: "POINTS",
            amount: -ENTRY_POINTS,
            balanceAfter: updated.points,
            refType: "mini_game",
            refId: created.id,
            note: `${game} entry fee`,
          },
        });
        const firstCard = game === "higher_lower" ? Number(status.split("|")[2]) : null;
        return { id: created.id, firstCard };
      });
      return {
        roundId: round.id,
        firstCard: round.firstCard,
        pointsSpent: ENTRY_POINTS,
        points: (await prisma.user.findUnique({ where: { id: req.user.uid }, select: { points: true } })).points,
      };
    } catch (e) {
      if (e instanceof ApiError) return reply.code(e.status).send({ error: e.code, ...e.extra });
      throw e;
    }
  });

  app.post("/finish", async (req, reply) => {
    const parsed = finishBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "bad_request" });
    const { roundId, choice } = parsed.data;
    try {
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.user.uid} FOR UPDATE`;
        const round = await tx.gameRound.findUnique({ where: { id: roundId } });
        if (!round || round.userId !== req.user.uid || !round.status.startsWith("MG_OPEN|")) {
          throw new ApiError(409, "round_closed");
        }
        const parts = round.status.split("|");
        const game = parts[1];
        if (!GAMES.includes(game)) throw new ApiError(400, "bad_round");
        if (!VALID_CHOICES[game].includes(choice)) throw new ApiError(400, "invalid_choice");

        const r = rng(round.seed);
        let outcome;
        let win = false;
        let draw = false;
        let displayOutcome = "";

        if (game === "head_tail") {
          outcome = pick(r, 2) === 0 ? "heads" : "tails";
          win = choice === outcome;
          displayOutcome = outcome === "heads" ? "Head" : "Tail";
        } else if (game === "dice") {
          outcome = String(1 + pick(r, 6));
          win = choice === outcome;
          displayOutcome = outcome;
        } else if (game === "higher_lower") {
          const first = Number(parts[2]);
          r(); // The first random value was already used to deal the opening card.
          const second = 1 + pick(r, 13);
          outcome = second > first ? "higher" : second < first ? "lower" : "same";
          win = choice === outcome;
          displayOutcome = `${cardName(first)} → ${cardName(second)}`;
        } else if (game === "color_pick") {
          outcome = pick(r, 2) === 0 ? "red" : "black";
          win = choice === outcome;
          displayOutcome = outcome === "red" ? "লাল" : "কালো";
        } else if (game === "find_ball") {
          outcome = String(1 + pick(r, 3));
          win = choice === outcome;
          displayOutcome = `বল ছিল কাপ ${outcome}-এ`;
        } else if (game === "rock_paper_scissors") {
          const moves = ["rock", "paper", "scissors"];
          outcome = moves[pick(r, 3)];
          draw = choice === outcome;
          win = !draw && (
            (choice === "rock" && outcome === "scissors") ||
            (choice === "paper" && outcome === "rock") ||
            (choice === "scissors" && outcome === "paper")
          );
          displayOutcome = outcome;
        }

        const reward = win ? REWARDS[game] : 0;
        const refund = draw && game === "rock_paper_scissors" ? ENTRY_POINTS : 0;
        const updated = await tx.user.update({
          where: { id: req.user.uid },
          data: {
            ...(reward ? { tokens: { increment: reward } } : {}),
            ...(refund ? { points: { increment: refund } } : {}),
          },
          select: { points: true, tokens: true },
        });
        await tx.gameRound.update({
          where: { id: round.id },
          data: {
            status: `MG_DONE_${game}_${win ? "WIN" : draw ? "DRAW" : "LOSE"}`,
            runs: reward,
            finishedAt: new Date(),
          },
        });
        if (reward) {
          await tx.transaction.create({
            data: {
              userId: req.user.uid,
              type: "GAME",
              currency: "TOKENS",
              amount: reward,
              balanceAfter: updated.tokens,
              refType: "mini_game",
              refId: round.id,
              note: `${game} win reward`,
            },
          });
        }
        if (refund) {
          await tx.transaction.create({
            data: {
              userId: req.user.uid,
              type: "GAME",
              currency: "POINTS",
              amount: refund,
              balanceAfter: updated.points,
              refType: "mini_game",
              refId: round.id,
              note: "Rock Paper Scissors draw refund",
            },
          });
        }
        return { game, win, draw, reward, refund, outcome: displayOutcome, points: updated.points, tokens: updated.tokens };
      });
      return { ok: true, ...result };
    } catch (e) {
      if (e instanceof ApiError) return reply.code(e.status).send({ error: e.code, ...e.extra });
      throw e;
    }
  });
}

module.exports = { miniGamesRoutes };