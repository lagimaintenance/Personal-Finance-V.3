import test from "node:test";
import assert from "node:assert/strict";
import { kirimPesanKeAgen, resetSesiAgen } from "../services/aiAgent.js";
import { buildDemoDataset } from "./demoDataset.js";

const snapshot = { ...buildDemoDataset(), accountSettings: {}, activeOverviewMonth: "all" };
function ask(text, postFn, accountKey = "A") {
  return kirimPesanKeAgen(text, snapshot, { provider: "deepseek", accountKey, postFn });
}
const answer = { data: { text: "OK" } };

test("a delayed Advisor reply cannot enter a different owner or reset conversation", async () => {
  for (const nextOwner of ["B", "A"]) {
    resetSesiAgen();
    let finish;
    const inFlight = ask("old message", () => new Promise(resolve => { finish = resolve; }));
    if (nextOwner === "A") resetSesiAgen();
    await ask("new message", async () => answer, nextOwner);
    finish(answer);
    await assert.rejects(inFlight, /Sesi telah berubah/);
    await ask("follow-up", async payload => {
      assert.deepEqual(payload.messages.slice(0,-1).map(m => m.content), ["new message", "OK"]);
      return answer;
    }, nextOwner);
  }
  resetSesiAgen();
});

test("Advisor keeps the latest five complete exchanges and one current prompt", async () => {
  resetSesiAgen();
  for (let n = 0; n < 7; n++) {
    await ask(String(n), async ({messages}) => {
      assert.equal(messages.length, Math.min(n * 2, 10) + 1);
      if (n === 6) assert.equal(messages[0].content, "1");
      return answer;
    });
  }
  resetSesiAgen();
});
