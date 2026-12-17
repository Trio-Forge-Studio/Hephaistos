import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const timestamp = () => integer({ mode: "timestamp_ms" });
const record = () => ({
  id: text().primaryKey(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull(),
});

export const user = sqliteTable("user", {
  ...record(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer({ mode: "boolean" }).notNull().default(false),
  image: text(),
});

const userId = () =>
  text()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

export const session = sqliteTable(
  "session",
  {
    ...record(),
    userId: userId(),
    token: text().notNull().unique(),
    expiresAt: timestamp().notNull(),
    ipAddress: text(),
    userAgent: text(),
  },
  (t) => [index("session_user").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    ...record(),
    userId: userId(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp(),
    refreshTokenExpiresAt: timestamp(),
    scope: text(),
    password: text(),
  },
  (t) => [index("account_user").on(t.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    ...record(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp().notNull(),
  },
  (t) => [index("verification_identifier").on(t.identifier)],
);

// One row per Checkout. `status` mirrors the payment in Stripe: pending, active or revoked.
export const entitlement = sqliteTable(
  "entitlement",
  {
    ...record(),
    userId: userId(),
    product: text().notNull(),
    status: text({ enum: ["pending", "active", "revoked"] }).notNull(),
    checkoutSessionId: text().unique(),
    paymentIntentId: text().unique(),
  },
  (t) => [index("entitlement_user").on(t.userId, t.status)],
);

export const stripeEvent = sqliteTable("stripeEvent", {
  id: text().primaryKey(),
  type: text().notNull(),
  createdAt: timestamp().notNull(),
});

export const deviceCode = sqliteTable("deviceCode", {
  id: text().primaryKey(),
  deviceCode: text().notNull().unique(),
  userCode: text().notNull().unique(),
  userId: text(),
  expiresAt: timestamp().notNull(),
  status: text().notNull(),
  lastPolledAt: timestamp(),
  pollingInterval: integer(),
  clientId: text(),
  scope: text(),
});
