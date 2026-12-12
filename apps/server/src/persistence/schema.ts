import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text().primaryKey(),
  name: text().notNull(),
  folder: text().notNull().unique(),
  createdAt: text().notNull(),
});

export const threads = sqliteTable("threads", {
  id: text().primaryKey(),
  projectId: text()
    .notNull()
    .references(() => projects.id),
  title: text().notNull(),
  folder: text().notNull().unique(),
  branch: text().notNull(),
  baseCommit: text().notNull(),
  createdAt: text().notNull(),
});

export const turns = sqliteTable("turns", {
  id: text().primaryKey(),
  threadId: text()
    .notNull()
    .references(() => threads.id),
  prompt: text().notNull(),
  createdAt: text().notNull(),
  sessionId: text(),
  result: text(),
});

export const publications = sqliteTable("publications", {
  id: text().primaryKey(),
  projectId: text()
    .notNull()
    .references(() => projects.id),
  threadId: text()
    .notNull()
    .references(() => threads.id),
  commit: text().notNull(),
  universeId: text().notNull(),
  placeId: text().notNull(),
  acceptedBy: text().notNull(),
  acceptedAt: text().notNull(),
  version: integer().notNull(),
});
