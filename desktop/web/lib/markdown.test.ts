import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, headings } from "./markdown";

const html = (source: string) => renderToStaticMarkup(createElement(Markdown, { source }));

describe("the help pages' Markdown", () => {
  it("writes each kind of block, and nothing as HTML that wasn't meant so", () => {
    expect(html("a <b> `x|y` **c `d`**\nand more")).toMatch(/^<p>a &lt;b&gt; <code[^>]*>x\|y<\/code> <strong>c <code[^>]*>d<\/code><\/strong> and more<\/p>$/);
    expect(html("1. one\n2. two\n- three").match(/<(ol|ul|li)/g)).toEqual(["<ol", "<li", "<li", "<ul", "<li"]);
    expect(html("```\n## not a heading\n```")).toContain("## not a heading</pre>");
    expect(html("| a | |\n| --- | --- |\n| 1 | 2 |").match(/<t[hd]/g)).toHaveLength(5);
  });

  it.each(["QUICK_START", "USER_GUIDE"])("%s leaves no marks behind, and its links lead somewhere", (name) => {
    const all = ["QUICK_START", "USER_GUIDE"].map((n) => readFileSync(`docs/mac/${n}.md`, "utf8")).join("\n");
    const out = html(readFileSync(`docs/mac/${name}.md`, "utf8"));
    const text = out.replace(/<(pre|code)[^>]*>[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "");
    expect(text).not.toMatch(/\*\*|`|\]\(|^\|/m);
    const ids = [...html(all).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    for (const [, to] of out.matchAll(/href="#([^"]+)"/g)) expect(ids).toContain(to);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("lists the sections", () => expect(headings("## A b\n```\n## no\n```\n## C, d")).toEqual([{ text: "A b", id: "a-b" }, { text: "C, d", id: "c-d" }]));
});
