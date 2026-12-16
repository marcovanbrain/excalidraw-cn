import { webcrypto } from "crypto";
import { TextDecoder, TextEncoder } from "util";
import {
  getCloudShareExpiresAt,
  protectCloudSceneKey,
  unlockCloudSceneKey,
} from "./cloudScenes";

describe("password-protected cloud scene links", () => {
  beforeAll(() => {
    Object.defineProperty(window, "crypto", {
      configurable: true,
      value: webcrypto as unknown as Crypto,
    });
    Object.defineProperty(global, "TextDecoder", {
      configurable: true,
      value: TextDecoder,
    });
    Object.defineProperty(global, "TextEncoder", {
      configurable: true,
      value: TextEncoder,
    });
  });

  it("wraps the scene key and unlocks it with the correct password", async () => {
    const sceneKey = "scene-encryption-key";
    const protectedKey = await protectCloudSceneKey(
      sceneKey,
      "a long passphrase",
    );

    expect(protectedKey).toMatch(/^pw1\./);
    expect(protectedKey).not.toContain(sceneKey);
    await expect(
      unlockCloudSceneKey(protectedKey, "a long passphrase"),
    ).resolves.toBe(sceneKey);
  });

  it("rejects an incorrect password", async () => {
    const protectedKey = await protectCloudSceneKey(
      "scene-encryption-key",
      "correct password",
    );

    await expect(
      unlockCloudSceneKey(protectedKey, "incorrect password"),
    ).rejects.toThrow();
  });

  it("keeps links without a password compatible with existing keys", async () => {
    const sceneKey = "existing-unwrapped-key";

    await expect(protectCloudSceneKey(sceneKey, "")).resolves.toBe(sceneKey);
  });

  it("calculates paste-style expiration times", () => {
    const now = 1_000_000;

    expect(getCloudShareExpiresAt("never", now)).toBeNull();
    expect(getCloudShareExpiresAt("10m", now)).toBe(now + 10 * 60 * 1000);
    expect(getCloudShareExpiresAt("1h", now)).toBe(now + 60 * 60 * 1000);
    expect(getCloudShareExpiresAt("1d", now)).toBe(now + 24 * 60 * 60 * 1000);
    expect(getCloudShareExpiresAt("1w", now)).toBe(
      now + 7 * 24 * 60 * 60 * 1000,
    );
    expect(getCloudShareExpiresAt("1m", now)).toBe(
      now + 30 * 24 * 60 * 60 * 1000,
    );
  });
});

