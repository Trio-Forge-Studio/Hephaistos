import { expect, test } from "vitest";
import { customDomain } from "./runtime.ts";

test("only an HTTPS host outside workers.dev gets a custom domain", () => {
  expect(customDomain("https://api.example.com")).toBe("api.example.com");
  expect(customDomain("https://rofoundry-cloud-staging.example.workers.dev")).toBeUndefined();
  expect(customDomain("http://127.0.0.1:8787")).toBeUndefined();
});
