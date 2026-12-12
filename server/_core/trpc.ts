import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { ensureSellerAccess, getActiveSellerMembership, getUserRoleById } from "../db";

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
    throw new TRPCError({ code: "FORBIDDEN", message: "A seller account is required." });
  }

  // Phase 35/38: joining means instant seller access. Self-heal accounts
  // that predate provisioning (or were promoted to admin before selling)
  // instead of locking them out; admin-suspended memberships stay blocked.
  const membership = (await getActiveSellerMembership(ctx.user.id))
    ?? (await ensureSellerAccess(ctx.user).catch(() => undefined));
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

    // Phase 45 — admin is decided on the server, every request: the
    // session only proves who you are (signed token, user loaded from
    // the database), and the role is re-read fresh from the database
    // here. Nothing the client sends — page state, headers, edited
    // requests — can grant admin, and a demoted admin loses access on
    // the very next request.
    const freshRole = ctx.user ? await getUserRoleById(ctx.user.id).catch(() => null) : null;
    if (!ctx.user || freshRole !== "admin") {
      console.warn(
        `[Admin] Denied admin request user=${ctx.user?.id ?? "anonymous"} role=${freshRole ?? "none"} path=${ctx.req.path}`,
      );
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: { ...ctx.user, role: "admin" as const },
      },
    });
  }),
);
