import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { getActiveSellerMembership } from "../db";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

const requireSeller = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user || (ctx.user.role !== "seller" && ctx.user.role !== "admin")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "An approved seller account is required." });
  }

  const membership = await getActiveSellerMembership(ctx.user.id);
  if (!membership) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your seller access is not active." });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
      sellerMembership: membership,
    },
  });
});

export const sellerProcedure = t.procedure.use(requireSeller);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
