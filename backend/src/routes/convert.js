const { z } = require("zod");
const { prisma } = require("../Prisma/Db");
const { authenticate } = require("../middleware/authMiddleware");
const { dayStartBD } = require("../lib/quota");

const DAY = 24 * 3600 * 1000;

// All numbers can be changed from .env
const POINTS_PER_TOKEN = Number(process.env.POINTS_PER_TOKEN || 100); // 100 points = 1 token
const MIN_TOKENS = Number(process.env.CONVERT_MIN_TOKENS || 10); // so at least 1000 points
const DAILY_CAP = Number(process.env.CONVERT_DAILY_CAP_TOKENS || 20); // tokens per day
const MIN_ACCOUNT_DAYS = Number(process.env.CONVERT_MIN_ACCOUNT_DAYS || 3);
const MIN_PREDICTIONS = Number(process.env.CONVERT_MIN_PREDICTIONS || 3);

class ApiError extends Error {
    constructor(status, code, extra = {}) {
        super(code);
        this.status = status;
        this.code = code;
        this.extra = extra;
    }
}

const body = z.object({ tokens: z.number().int().positive().max(100000) });

// Tokens this user already got from conversion today (Bangladesh day).
async function convertedToday(db, userId) {
    const agg = await db.transaction.aggregate({
        where: {
            userId,
            type: "CONVERT",
            currency: "TOKENS",
            createdAt: { gte: dayStartBD() },
        },
        _sum: { amount: true },
    });
    return agg._sum.amount || 0;
}

async function convertRoutes(app) {
    app.addHook("preHandler", authenticate);

    // GET /convert/info  -> everything the convert box needs
    app.get("/info", async (req) => {
        const userId = req.user.uid;
        const me = await prisma.user.findUnique({
            where: { id: userId },
            select: { points: true, createdAt: true },
        });
        const used = await convertedToday(prisma, userId);
        const played = await prisma.prediction.count({
            where: { userId, status: { not: "REFUNDED" } },
        });
        const availableAt = new Date(me.createdAt.getTime() + MIN_ACCOUNT_DAYS * DAY);

        return {
            points: me.points,
            pointsPerToken: POINTS_PER_TOKEN,
            minTokens: MIN_TOKENS,
            dailyCap: DAILY_CAP,
            usedToday: used,
            left: Math.max(0, DAILY_CAP - used),
            accountAgeOk: availableAt <= new Date(),
            availableAt,
            predictionsOk: played >= MIN_PREDICTIONS,
            needPredictions: MIN_PREDICTIONS,
        };
    });

    // POST /convert  { tokens }   -> spends tokens x POINTS_PER_TOKEN points
    app.post("/", async (req, reply) => {
        const b = body.safeParse(req.body);
        if (!b.success) return reply.code(400).send({ error: "bad_request" });

        const userId = req.user.uid;
        const tokens = b.data.tokens;

        try {
            const out = await prisma.$transaction(async (tx) => {
                // one request at a time per user (no double spending)
                await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
                const user = await tx.user.findUnique({ where: { id: userId } });

                if (tokens < MIN_TOKENS) {
                    throw new ApiError(400, "below_minimum", { min: MIN_TOKENS });
                }

                const availableAt = new Date(user.createdAt.getTime() + MIN_ACCOUNT_DAYS * DAY);
                if (availableAt > new Date()) {
                    throw new ApiError(403, "account_too_new", { availableAt });
                }

                const played = await tx.prediction.count({
                    where: { userId, status: { not: "REFUNDED" } },
                });
                if (played < MIN_PREDICTIONS) {
                    throw new ApiError(403, "not_enough_predictions", { need: MIN_PREDICTIONS });
                }

                const used = await convertedToday(tx, userId);
                const left = Math.max(0, DAILY_CAP - used);
                if (tokens > left) throw new ApiError(429, "convert_limit", { left });

                const cost = tokens * POINTS_PER_TOKEN;
                if (user.points < cost) {
                    throw new ApiError(402, "insufficient_points", { need: cost, have: user.points });
                }

                const updated = await tx.user.update({
                    where: { id: userId },
                    data: { points: { decrement: cost }, tokens: { increment: tokens } },
                    select: { points: true, tokens: true },
                });

                // two ledger rows: points go out, tokens come in
                await tx.transaction.createMany({
                    data: [
                        {
                            userId,
                            type: "CONVERT",
                            currency: "POINTS",
                            amount: -cost,
                            balanceAfter: updated.points,
                            refType: "convert",
                            note: `${cost} points -> ${tokens} tokens`,
                        },
                        {
                            userId,
                            type: "CONVERT",
                            currency: "TOKENS",
                            amount: tokens,
                            balanceAfter: updated.tokens,
                            refType: "convert",
                            note: `${cost} points -> ${tokens} tokens`,
                        },
                    ],
                });

                return { points: updated.points, tokens: updated.tokens, spent: cost, left: left - tokens };
            });

            return { ok: true, ...out };
        } catch (e) {
            if (e instanceof ApiError) {
                return reply.code(e.status).send({ error: e.code, ...e.extra });
            }
            throw e;
        }
    });
}

module.exports = { convertRoutes };