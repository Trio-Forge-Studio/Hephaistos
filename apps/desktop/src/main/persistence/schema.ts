import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text().primaryKey(),
  name: text().notNull(),
  folder: text().notNull().unique(),
  createdAt: text().notNull(),
});
