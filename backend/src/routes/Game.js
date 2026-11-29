const { z } = require("zod");
const { prisma } = require("../Prisma/Db");
const { authenticate } = require("../middleware/authMiddleware");
const { dayStartBD } = require("../lib/quota");

// ---- numbers you can change from .env ----
const DAILY_ROUNDS = Number(process.env.GAME_DAILY_ROUNDS || 5); // rounds per day
const POINTS_PER_RUN = Number(process.env.GAME_POINTS_PER_RUN || 1); // 1 run = 1 point
const BALLS = 6;
const MAX_ROUND_MS = 5 * 60 * 1000; // a round must be finished within 5 minutes

// ---- game rules (the SAME code is in the frontend GamePage.jsx) ----
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// How long (ms) each ball takes to reach the bat. Later balls are faster.
function durations(seed) {
    const r = rng(seed);
    return Array.from({ length: BALLS }, (_, i) => Math.round(1100 - i * 60 - r() * 150));
}

// tap = ms after the ball was released (null = no tap). Perfect = exactly `dur`.
function runsFor(tap, dur) {
    if (tap === null || tap === undefined) return 0;
    const err = Math.abs(tap - dur);
    if (err <= 70) return 6;
    if (err <= 130) return 4;
    if (err <= 200) return 2;
    if (err <= 300) return 1;
    return 0;
}

class ApiError extends Error {
    constructor(status, code, extra = {}) {
        super(code);
        this.status = status;
        this.code = code;
        this.extra = extra;
    }
}

const finishBody = z.object({
    roundId: z.number().int().positive(),
    taps: z.array(z.number().min(0).max(5000).nullable()).length(BALLS),
});

async function gamesRoutes(app) {
    app.addHook("preHandler", authenticate);

    // GET /games/info -> rounds left today + today's top players
    app.get("/info", async (req) => {
        const userId = req.user.uid;
        const since = dayStartBD();

        const used = await prisma.gameRound.count({
            where: { userId, startedAt: { gte: since } },
        });
        const mine = await prisma.gameRound.aggregate({
            where: { userId, status: "DONE", startedAt: { gte: since } },
            _sum: { runs: true, points: true },
        });

        const top = await prisma.gameRound.groupBy({
            by: ["userId"],
            where: { status: "DONE", startedAt: { gte: since } },
            _sum: { runs: true },
            orderBy: { _sum: { runs: "desc" } },
            take: 10,
        });
        const users = await prisma.user.findMany({
            where: { id: { in: top.map((t) => t.userId) } },
            select: { id: true, firstName: true, username: true },
        });
        const nameOf = (id) => {
            const u = users.find((x) => x.id === id);
            return u?.firstName || u?.username || "ইউজার";
        };

        return {
            dailyRounds: DAILY_ROUNDS,
            left: Math.max(0, DAILY_ROUNDS - used),
            pointsPerRun: POINTS_PER_RUN,
            maxPerRound: BALLS * 6 * POINTS_PER_RUN,
            todayRuns: mine._sum.runs || 0,
            todayPoints: mine._sum.points || 0,
            top: top.map((t, i) => ({
                rank: i + 1,
                name: nameOf(t.userId),
                runs: t._sum.runs || 0,
                me: t.userId === userId,
            })),
        };
    });

    // POST /games/start -> creates a round, gives the seed
    app.post("/start", async (req, reply) => {
        const userId = req.user.uid;
        try {
            const round = await prisma.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

                const used = await tx.gameRound.count({
                    where: { userId, startedAt: { gte: dayStartBD() } },
                });
                if (used >= DAILY_ROUNDS) throw new ApiError(429, "game_limit");

                // an unfinished older round is thrown away (it still counts as played)
                await tx.gameRound.updateMany({
                    where: { userId, status: "OPEN" },
                    data: { status: "EXPIRED" },
                });

                return tx.gameRound.create({
                    data: { userId, seed: Math.floor(Math.random() * 2147483647) },
                });
            });

            return { roundId: round.id, seed: round.seed, left: DAILY_ROUNDS - 1 };
        } catch (e) {
            if (e instanceof ApiError) return reply.code(e.status).send({ error: e.code, ...e.extra });
            throw e;
        }
    });

    // POST /games/finish { roundId, taps:[6 numbers or null] }
    // The server replays the round from the seed, so a made-up score is useless:
    // only real tap times that match the ball speeds give runs.
    app.post("/finish", async (req, reply) => {
        const b = finishBody.safeParse(req.body);
        if (!b.success) return reply.code(400).send({ error: "bad_request" });

        const userId = req.user.uid;
        const { roundId, taps } = b.data;

        try {
            const out = await prisma.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

                const round = await tx.gameRound.findUnique({ where: { id: roundId } });
                if (!round || round.userId !== userId) throw new ApiError(404, "round_not_found");
                if (round.status !== "OPEN") throw new ApiError(409, "round_closed");

                const elapsed = Date.now() - round.startedAt.getTime();
                const durs = durations(round.seed);

                // a real round takes at least the time the balls need to arrive
                const minMs = durs.reduce((s, d) => s + d + 300, 0) * 0.7;
                // (we RETURN instead of throwing here, because a throw would undo the
                // "EXPIRED" update below)
                if (elapsed > MAX_ROUND_MS || elapsed < minMs) {
                    await tx.gameRound.update({
                        where: { id: round.id },
                        data: { status: "EXPIRED", finishedAt: new Date() },
                    });
                    return elapsed > MAX_ROUND_MS
                        ? { fail: { status: 410, code: "round_expired" } }
                        : { fail: { status: 400, code: "round_invalid" } };
                }

                const per = durs.map((d, i) => runsFor(taps[i], d));
                const runs = per.reduce((s, r) => s + r, 0);
                const points = runs * POINTS_PER_RUN;

                await tx.gameRound.update({
                    where: { id: round.id },
                    data: { status: "DONE", runs, points, finishedAt: new Date() },
                });

                let pointsAfter;
                if (points > 0) {
                    const u = await tx.user.update({
                        where: { id: userId },
                        data: { points: { increment: points } },
                        select: { points: true },
                    });
                    pointsAfter = u.points;
                    await tx.transaction.create({
                        data: {
                            userId,
                            type: "GAME",
                            currency: "POINTS",
                            amount: points,
                            balanceAfter: pointsAfter,
                            refType: "game",
                            refId: round.id,
                        },
                    });
                } else {
                    const u = await tx.user.findUnique({ where: { id: userId }, select: { points: true } });
                    pointsAfter = u.points;
                }

                return { per, runs, points, pointsAfter };
            });

            if (out.fail) return reply.code(out.fail.status).send({ error: out.fail.code });
            return { ok: true, ...out };
        } catch (e) {
            if (e instanceof ApiError) return reply.code(e.status).send({ error: e.code, ...e.extra });
            throw e;
        }
    });
}

module.exports = { gamesRoutes };