import { expect, it } from "vitest";
import { z } from "zod";
import { gameLink } from "./game-links";
import { reservedLiveId } from "./reserved-link";

it("keeps the pre-launch URL contract stable across deployments", () => {
  const id = reservedLiveId("example-project");
  expect(id).toBe("bd12f654-cf55-4589-855b-d06f17031ae5");
  expect(z.uuidv4().safeParse(id).success).toBe(true);
  expect(reservedLiveId("another-project")).not.toBe(id);
  expect(gameLink("https://example.test", id)?.url).toBe("https://example.test/live/" + id);
});
