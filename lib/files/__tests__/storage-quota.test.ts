import { describe, it, expect } from "vitest";
import { physicalStorageCapBytes } from "../storage-quota";

describe("physicalStorageCapBytes", () => {
  it("returns 0 when env is missing or invalid", () => {
    delete process.env.STORAGE_PHYSICAL_CAP_GB;
    expect(physicalStorageCapBytes()).toBe(0);
    process.env.STORAGE_PHYSICAL_CAP_GB = "abc";
    expect(physicalStorageCapBytes()).toBe(0);
    process.env.STORAGE_PHYSICAL_CAP_GB = "0";
    expect(physicalStorageCapBytes()).toBe(0);
    process.env.STORAGE_PHYSICAL_CAP_GB = "-5";
    expect(physicalStorageCapBytes()).toBe(0);
  });

  it("converts GB to bytes and floors", () => {
    process.env.STORAGE_PHYSICAL_CAP_GB = "100";
    expect(physicalStorageCapBytes()).toBe(100 * 1024 * 1024 * 1024);
    process.env.STORAGE_PHYSICAL_CAP_GB = "0.5";
    expect(physicalStorageCapBytes()).toBe(Math.floor(0.5 * 1024 * 1024 * 1024));
  });
});
