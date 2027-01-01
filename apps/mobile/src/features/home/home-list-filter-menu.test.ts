import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  buildHomeListFilterMenuItems,
  THREAD_LIST_STATUS_FILTER_OPTIONS,
  threadListStatusFilterLabel,
} from "./home-list-filter-menu";

describe("buildHomeListFilterMenuItems", () => {
  it("includes Environment, Project, and Status sections and selects status options", () => {
    const onEnvironmentChange = vi.fn();
    const onProjectChange = vi.fn();
    const onStatusChange = vi.fn();
    const items = buildHomeListFilterMenuItems({
      environments: [
        { environmentId: EnvironmentId.make("env-1"), label: "Local", icon: "server.rack" },
      ],
      projects: [{ key: "env-1:proj-1", label: "t3code" }],
      selectedEnvironmentId: null,
      selectedProjectKey: null,
      selectedStatus: "running",
      onEnvironmentChange,
      onProjectChange,
      onStatusChange,
    });

    expect(items.map((section) => section.id)).toEqual(["environment", "project", "status"]);
    const statusSection = items[2]!;
    expect(statusSection.title).toBe("Status");
    if (!("items" in statusSection)) {
      throw new Error("Expected Status filter menu section to have nested items");
    }
    const statusItems = statusSection.items.filter(
      (item): item is Extract<typeof item, { readonly onPress: () => void }> => "onPress" in item,
    );
    expect(statusItems.map((item) => [item.id, item.title, item.selected])).toEqual([
      ["status:all", "All statuses", false],
      ["status:running", "Running", true],
      ["status:completed", "Completed", false],
      ["status:stopped", "Stopped", false],
      ["status:failed", "Failed", false],
    ]);

    statusItems.find((item) => item.id === "status:completed")?.onPress();
    statusItems.find((item) => item.id === "status:all")?.onPress();
    expect(onStatusChange.mock.calls).toEqual([["completed"], [null]]);
  });

  it("formats labels for every status filter option", () => {
    expect(
      THREAD_LIST_STATUS_FILTER_OPTIONS.map((option) => threadListStatusFilterLabel(option.value)),
    ).toEqual(["Running", "Completed", "Stopped", "Failed"]);
  });
});
