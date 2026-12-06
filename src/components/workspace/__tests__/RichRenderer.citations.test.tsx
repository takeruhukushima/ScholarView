import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderInlineText } from "../RichRenderer";

function renderText(text: string, footnoteLabels?: Set<string>) {
  return render(
    <p>
      {renderInlineText(text, "t", {
        citationNumberByKey: new Map([["doe2020", 1]]),
        footnoteLabels,
      })}
    </p>,
  ).container;
}

describe("renderInlineText citations", () => {
  it("renders [^key] and [@key] with the same citation number and link", () => {
    const container = renderText("A [@doe2020] B [^doe2020]");
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual(["1", "1"]);
    expect(links[0].getAttribute("href")).toBe(links[1].getAttribute("href"));
  });

  it("renders grouped pandoc and footnote-style citations as one chip", () => {
    const container = renderText("[@doe2020; @missing] [^doe2020][^missing]");
    expect(container.textContent).toBe("[1, ?] [1, ?]");
  });

  it("keeps defined footnotes as plain text and shows unresolved keys as missing", () => {
    const container = renderText("Claim[^note] and [^unknown]", new Set(["note"]));
    expect(container.textContent).toBe("Claim[^note] and [?]");
  });
});
