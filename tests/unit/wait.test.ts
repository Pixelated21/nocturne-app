import { expect, test } from "bun:test";

import { minutes } from "../../packages/ui/src/lib/wait";

test("retry times are whole minutes, rounded up", () => {
  expect([1, 60, 61, 3600].map(minutes)).toEqual(["1 minute", "1 minute", "2 minutes", "60 minutes"]);
});

test("L6 a day-long wait reads in hours", () => {
  expect([7199, 7200, 86_400].map(minutes)).toEqual(["120 minutes", "2 hours", "24 hours"]);
});
