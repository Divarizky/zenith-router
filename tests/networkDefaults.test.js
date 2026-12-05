import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";
import "../src/index.js";

test("configures IPv4-first DNS and a short Happy Eyeballs attempt timeout", () => {
  assert.equal(dns.getDefaultResultOrder(), "ipv4first");
  assert.equal(net.getDefaultAutoSelectFamilyAttemptTimeout(), 300);
});
