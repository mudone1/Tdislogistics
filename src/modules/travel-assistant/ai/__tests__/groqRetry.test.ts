import { groqJsonCompletion } from "../groqClient";

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const ok = () => answer(200, { choices: [{ message: { content: "{}" } }] });
const busy = (wait: string) => answer(429, { error: "rate" }, { "retry-after": wait });
const spoiled = () => answer(400, { error: { code: "json_validate_failed" } });

describe("Groq when it is busy", () => {
  const get = jest.spyOn(global, "fetch");
  beforeEach(() => {
    process.env.GROQ_API_KEY = "test";
    get.mockReset();
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterAll(() => {
    delete process.env.GROQ_API_KEY;
    get.mockRestore();
  });
  const run = (...answers: Response[]) => {
    answers.forEach((a) => get.mockResolvedValueOnce(a));
    return groqJsonCompletion([{ role: "user", content: "x" }], () => 40_000);
  };
  it("waits the short time Groq gives, then asks again", async () => {
    await expect(run(busy("0"), busy("0"), ok())).resolves.toBe("{}");
    expect(get).toHaveBeenCalledTimes(3);
  });
  it("doesn't wait minutes", async () => {
    await expect(run(busy("600"), busy("600"))).rejects.toThrow("429");
    expect(get).toHaveBeenCalledTimes(2);
  });
  it("a spoiled answer goes to the next model, and is tried once more", async () => {
    await expect(run(spoiled(), ok())).resolves.toBe("{}");
    get.mockClear();
    await expect(run(spoiled(), spoiled(), ok())).resolves.toBe("{}");
  });
  it("a refused key is not tried again", async () => {
    await expect(run(answer(401, {}))).rejects.toThrow("401");
    expect(get).toHaveBeenCalledTimes(1);
  });
});
