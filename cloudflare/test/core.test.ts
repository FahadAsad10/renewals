import { describe, expect, it } from "vitest";
import { cleanItem, nextReminder, reminderDates, reminderText, status, toIcs } from "../src/core";

describe("core", () => {
  it("fills in the lead days for the kind", () => {
    const item = cleanItem({ title: " My permesso ", kind: "permesso", expires_on: "2027-06-30" });
    expect(item.title).toBe("My permesso");
    expect(item.lead_days).toEqual([90, 60, 30, 7]);
  });

  it("refuses bad input with a message a person can read", () => {
    expect(() => cleanItem({ title: "", expires_on: "2027-01-01" })).toThrow(/Give it a name/);
    expect(() => cleanItem({ title: "x", expires_on: "2027-02-30" })).toThrow(/date like/);
    expect(() => cleanItem({ title: "x", kind: "boat", expires_on: "2027-02-01" })).toThrow(/Unknown kind/);
    expect(() => cleanItem({ title: "x", expires_on: "2027-02-01", lead_days: [400] })).toThrow(/between 1 and 6/);
    expect(() => cleanItem({ title: "x", expires_on: "2027-02-01", lead_days: ["a"] })).toThrow(/whole numbers/);
  });

  it("works out reminder days, including the expiry day", () => {
    expect(reminderDates("2027-03-31", [30, 7])).toEqual(["2027-03-01", "2027-03-24", "2027-03-31"]);
    expect(nextReminder("2027-03-31", [30, 7], "2027-03-02")).toBe("2027-03-24");
    expect(nextReminder("2027-03-31", [30, 7], "2027-04-01")).toBeNull();
  });

  it("labels and words things the way the page expects", () => {
    expect(status("2027-01-01", "2027-01-02")).toBe("expired");
    expect(status("2027-01-20", "2027-01-02")).toBe("soon");
    expect(status("2027-06-20", "2027-01-02")).toBe("fine");
    expect(reminderText("Passport", "2027-03-31", "2027-03-01")).toBe("Passport expires in 30 days, on 31 March 2027.");
    expect(reminderText("Passport", "2027-03-31", "2027-03-30")).toBe("Passport expires tomorrow (31 March 2027).");
  });

  it("writes a calendar feed with alarms", () => {
    const ics = toIcs(
      [{ item_id: "a1", title: "Car, insurance", kind: "insurance", expires_on: "2027-05-01", lead_days: [7, 0], notes: "", next_reminder: null }],
      "L1",
    );
    expect(ics).toContain("DTSTART;VALUE=DATE:20270501");
    expect(ics).toContain("SUMMARY:Car\\, insurance expires");
    expect(ics).toContain("TRIGGER:-P7D");
    expect(ics).toContain("TRIGGER:PT9H");
  });
});
