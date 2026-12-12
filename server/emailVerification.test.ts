import { describe, expect, it } from "vitest";
import { buildEmailMessage } from "./mailer";
import { verificationEmailHtml } from "./db";

describe("email verification (Phase 37)", () => {
  it("renders the kit-style HTML with the spaced code", () => {
    const html = verificationEmailHtml("123456", "Verify your email");
    expect(html).toContain("1 2 3 4 5 6");
    expect(html).toContain("Verify your email");
    expect(html).toContain("expires in 10 minutes");
    expect(html).toContain("#10181f");
    expect(html).toContain("BINGWA");
    expect(html).toContain("bingwa.hencill.com");
    expect(html).toContain("info@hencill.com");
  });

  it("builds a multipart message with text and HTML parts", () => {
    const message = buildEmailMessage(
      {
        to: "seller@example.com",
        subject: "Verify your Bingwa email",
        text: "Your Bingwa verification code is 123456.",
        html: verificationEmailHtml("123456", "Verify your email"),
      },
      "Bingwa <info@hencill.com>",
    );
    expect(message).toContain("multipart/alternative");
    expect(message).toContain("Content-Type: text/plain");
    expect(message).toContain("Content-Type: text/html");
    expect(message).toContain("code is 123456");
    expect(message).toContain("1 2 3 4 5 6");
  });
});

import { brandedMessageHtml } from "./db";

describe("branded message email (Phase 39 admin replies)", () => {
  it("shows Bingwa branding and escapes the reply body", () => {
    const html = brandedMessageHtml("Reply from Bingwa support", "Fixed <b>now</b>\nThanks!", "Jinwill Onginjo");
    expect(html).toContain("BINGWA");
    expect(html).toContain("Hi Jinwill,");
    expect(html).toContain("Fixed &lt;b&gt;now&lt;/b&gt;<br>Thanks!");
    expect(html).not.toContain("YOUR CODE");
  });
});
