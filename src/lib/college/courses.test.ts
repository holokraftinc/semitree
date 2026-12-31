import { describe, expect, it } from "vitest";
import { ACCEPT, enrolLines, fileError, guessCategory, MAX_FILE, sizeText, tidyName } from "./course-files";
import { can, canSomewhere, isStaff, showCode, tidyCode, type Rights } from "./courses";
import { joinLink } from "./routes";
import { activityText, notificationText } from "./text";

describe("files of a course", () => {
  it("takes documents, images and hardware source, and nothing a browser would run", () => {
    for (const n of ["notes.PDF", "adder.v", "tb.sv", "top.vhdl", "slides.pptx", "lab.zip"]) expect(fileError({ name: n, size: 10 })).toBeNull();
    for (const n of ["page.html", "logo.svg", "run.js", "setup.exe", "noending", "a.pdf.exe"]) expect(fileError({ name: n, size: 10 })).toMatch(/can't be uploaded/);
    expect(ACCEPT).not.toMatch(/html|svg|\.js/);
  });
  it("refuses empty and large files", () => {
    expect(fileError({ name: "a.pdf", size: 0 })).toMatch(/empty/);
    expect(fileError({ name: "a.pdf", size: MAX_FILE + 1 })).toMatch(/25 MB/);
  });
  it("keeps names readable and within what the database takes", () => {
    expect(tidyName("../a\\b\u0000.v")).toBe(".._a_b_.v");
    const long = tidyName(`${"x".repeat(300)}.pdf`);
    expect(long).toHaveLength(200);
    expect(long.endsWith(".pdf")).toBe(true);
  });
  it("guesses the type from the name", () => {
    expect(["mux_tb.v", "tb_mux.sv", "mux.v", "stable.v", "w1.pptx", "x.png", "lab.zip", "a.pdf"].map(guessCategory)).toEqual(["testbench", "testbench", "source_file", "source_file", "presentation", "image", "practice", "lecture_notes"]);
    expect([sizeText(500), sizeText(2048), sizeText(3.5 * 1024 * 1024), sizeText(null)]).toEqual(["500 bytes", "2 KB", "3.5 MB", ""]);
  });
});

describe("lists of students", () => {
  it("reads one in a line, a pasted column, and a CSV file by its heading", () => {
    expect(enrolLines(" 24EC001 \n\n24EC002\r\na@b.co")).toEqual(["24EC001", "24EC002", "a@b.co"]);
    expect(enrolLines("Name,Roll No\nAsha,24EC001\nBala,24EC002")).toEqual(["24EC001", "24EC002"]);
    expect(enrolLines("roll;email\n1;a@b.co")).toEqual(["a@b.co"]);
    expect(enrolLines("24EC001\tAsha\n24EC002\tBala")).toEqual(["24EC001", "24EC002"]);
    expect(enrolLines("")).toEqual([]);
  });
});

describe("joining codes", () => {
  it("are typed in any way", () => {
    expect(tidyCode(" abcde-23456 ")).toBe("ABCDE23456");
    expect(showCode("ABCDE23456")).toBe("ABCDE-23456");
  });
  it("travel in the fragment of a link", () => {
    expect(joinLink("https://semitree.in", "ABCDE23456")).toBe("https://semitree.in/college/join/#c=ABCDE23456");
  });
});

describe("rights in a course", () => {
  const section: Rights = { course: [], sections: { a: ["view", "manage_resources"], b: [] }, admin: false, student: false };
  it("a right in one section is not one in the course or in another section", () => {
    expect(can(section, "manage_resources", "a")).toBe(true);
    expect(can(section, "manage_resources", "b")).toBe(false);
    expect(can(section, "manage_resources")).toBe(false);
    expect(canSomewhere(section, "manage_resources")).toBe(true);
    expect(isStaff(section)).toBe(true);
    expect(isStaff({ course: [], sections: {}, admin: false, student: true })).toBe(false);
  });
});

describe("words", () => {
  const act = (entity: string, action: "insert" | "update", now: object, about = "Asha") => activityText({ id: 1, at: "", action, entity, about, actor: "Ravi", detail: { new: now as Record<string, unknown> } });
  it("say what happened in a course", () => {
    expect(act("course_enrolments", "insert", { status: "active", source: "staff" })).toBe("Ravi enrolled Asha");
    expect(act("course_enrolments", "insert", { status: "pending", source: "join_code" })).toBe("Asha asked to join the course");
    expect(act("course_enrolments", "update", { status: "removed" })).toBe("Ravi took Asha off the course");
    expect(act("course_enrolments", "update", { section_id: "x" })).toBe("Ravi moved Asha to another section");
    expect(act("course_staff", "insert", { role: "teaching_assistant", status: "active" })).toBe("Ravi added Asha as a teaching assistant to the course");
    expect(act("course_resources", "update", { status: "published" }, "Notes")).toBe("Ravi published the material Notes");
    expect(act("course_resources", "insert", { status: "published" }, "Notes")).toBe("Ravi added the material Notes");
    expect(act("courses", "update", { status: "archived" }, "EC301")).toBe("Ravi archived the course EC301");
  });
  it("tell a person about their courses", () => {
    expect(notificationText({ kind: "course_enrolled", data: { institution: "MIT", course: "EC301 Digital" } })).toBe("You are now in the course EC301 Digital at MIT.");
    expect(notificationText({ kind: "course_removed", data: { institution: "MIT", course: "EC301 Digital", request: true } })).toBe("Your request to join EC301 Digital at MIT was declined.");
    expect(notificationText({ kind: "course_staff", data: { institution: "MIT", course: "EC301 Digital", role: "faculty" } })).toBe("You are now a teacher of the course EC301 Digital at MIT.");
  });
});
