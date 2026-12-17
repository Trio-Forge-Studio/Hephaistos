import { titleRequest } from "./Agent.ts";
import { PassThrough } from "node:stream";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vitest";
import { CodexError } from "./Codex.ts";
import { codexProblem, generateText } from "./CodexText.ts";

const execFile = vi.hoisted(() =>
  vi.fn<
    (
      executable: string,
      args: string[],
      options: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal },
      finish: (error: Error | null, stdout: string, stderr?: string) => void,
    ) => { stdin: PassThrough }
  >(),
);
vi.mock("node:child_process", () => ({ execFile }));

afterEach(() => {
  vi.unstubAllEnvs();
  execFile.mockReset();
});

it("sends only redacted context on stdin to a separate, ephemeral Codex process", async () => {
  vi.stubEnv("OPENAI_API_KEY", "secret-key");
  vi.stubEnv("ANTHROPIC_API_KEY", "other-key");
  const stdin = new PassThrough();
  execFile.mockImplementation((_file, _args, _options, finish) => {
    stdin.on("finish", () => finish(null, "Fix counter speed secret-key\n"));
    return { stdin };
  });
  const title = await Effect.runPromise(
    generateText("home", titleRequest("Counter", "Speed up secret-key")),
  );
  expect(title).toBe("Fix counter speed [redacted]");
  expect(stdin.read().toString()).toBe(
    JSON.stringify({ project: "Counter", message: "Speed up [redacted]" }),
  );
  const [file, args, options] = execFile.mock.calls[0]!;
  expect(file).toMatch(/codex(?:\.exe)?$/);
  expect(options.cwd).toBe("home");
  expect(options.env.ANTHROPIC_API_KEY).toBeUndefined();
  const command = args.join(" ");
  expect(command).not.toMatch(/Counter|Speed up|secret-key/);
  expect(command).toContain("--sandbox read-only");
  expect(command).toContain("--model gpt-5.6-luna");
  expect(command).not.toContain("model_reasoning_effort");
  expect(command).toContain("--thread-source thread_title");
  expect(args).toEqual(
    expect.arrayContaining([
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "agents.max_depth=0",
      'approval_policy="never"',
    ]),
  );
  for (const feature of ["shell_tool", "hooks", "apps", "plugins"])
    expect(command).toContain("--disable " + feature);
});

it("redacts a credential that crosses the title input limit", () => {
  vi.stubEnv("OPENAI_API_KEY", "secret-key");
  const { input } = titleRequest("Game", "x".repeat(3994) + "secret-key");
  expect(input).not.toContain("secret");
});

it("runs a tool-free non-title request without putting the prompt on the command line", async () => {
  const stdin = new PassThrough();
  execFile.mockImplementation((_file, _args, _options, finish) => {
    stdin.on("finish", () => finish(null, "import bpy"));
    return { stdin };
  });
  expect(
    await Effect.runPromise(
      generateText("home", { instructions: "Write Python", input: "tree", model: "custom" }),
    ),
  ).toBe("import bpy");
  expect(stdin.read().toString()).toBe("tree");
  const args = execFile.mock.calls[0]![1].join(" ");
  expect(args).toContain("Write Python");
  expect(args).toContain("--disable shell_tool");
  expect(args).not.toMatch(/tree|thread_title/);
});

it("uses the chosen text model for the Codex title process", async () => {
  execFile.mockImplementation((_file, _args, _options, finish) => {
    finish(null, "New title");
    return { stdin: new PassThrough() };
  });
  await Effect.runPromise(
    generateText("home", titleRequest("Game", "Change score", "custom-codex", "persistent")),
  );
  const args = execFile.mock.calls[0]![1];
  expect(args[args.indexOf("--model") + 1]).toBe("custom-codex");
  expect(args.join(" ")).toContain('-c model_reasoning_effort="persistent"');
});

it("discards failed output and CLI diagnostics", async () => {
  execFile.mockImplementation((_file, _args, _options, finish) => {
    finish(new Error("private diagnostic"), "private output", "ERROR: private stderr");
    return { stdin: new PassThrough() };
  });
  const failure = await Effect.runPromise(
    Effect.flip(generateText("home", titleRequest("Counter", "Faster"))),
  );
  expect(failure).toBeInstanceOf(CodexError);
  expect(failure.problem).toBeUndefined();
  expect(JSON.stringify(failure)).not.toContain("private");
});

it("names the problem in the CLI's error lines and keeps their text private", async () => {
  execFile.mockImplementation((_file, _args, _options, finish) => {
    finish(
      new Error("Command failed"),
      "",
      "workdir: C:\\Users\\private\nERROR: You've hit your usage limit. Upgrade to Pro or try again in 2 hours.\n",
    );
    return { stdin: new PassThrough() };
  });
  const failure = await Effect.runPromise(
    Effect.flip(generateText("home", titleRequest("Counter", "Faster"))),
  );
  expect(failure).toBeInstanceOf(CodexError);
  expect(failure.problem).toBe("limit");
  expect(JSON.stringify(failure)).not.toMatch(/private|Upgrade/);
});

it.each([
  ["ERROR: You've hit your usage limit. Try again in 3 hours.", "limit"],
  ["ERROR: exceeded retry limit, last status: 429 Too Many Requests", "limit"],
  ["ERROR: The 'nope' model is not supported when using Codex with a ChatGPT account.", "model"],
  ["ERROR: unexpected status 503 Service Unavailable: overloaded", "overloaded"],
  ["ERROR: unexpected status 500 Internal Server Error", "server"],
  ["ERROR: unexpected status 401 Unauthorized", "authentication"],
  ["ERROR: something else", undefined],
  ['user\n{"transcript":"we hit the rate limit and the model is not supported"}', undefined],
] as const)("reads %j as %s", (stderr, problem) => {
  expect(codexProblem(stderr)).toBe(problem);
});

it("cancels the title process when the request is interrupted", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  execFile.mockImplementation((_file, _args, { signal }) => {
    started.resolve(signal);
    return { stdin: new PassThrough() };
  });
  const controller = new AbortController();
  const running = Effect.runPromise(generateText("home", titleRequest("Counter", "Faster")), {
    signal: controller.signal,
  });
  const child = await started.promise;
  controller.abort();
  await expect(running).rejects.toBeDefined();
  expect(child.aborted).toBe(true);
});

it("reports the tokens Codex counted when the caller asks for usage", async () => {
  execFile.mockImplementation((_file, _args, _options, finish) => {
    finish(
      null,
      "Hello there.\n",
      "user\ntokens used\n1\ncodex\nHello there.\ntokens used\n13\u202f978\n",
    );
    return { stdin: new PassThrough() };
  });
  const onUsage = vi.fn();
  expect(
    await Effect.runPromise(
      generateText("home", { instructions: "Clean", input: "hello there", onUsage }),
    ),
  ).toBe("Hello there.");
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({ tokens: 13978 });
});
