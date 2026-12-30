import { test, expect } from "@playwright/test";
import v from "../values";
import { styles } from "../utils";

const helpers = [
  ["text", "color"],
  ["background", "backgroundColor"],
];

test.describe("Helpers/Color", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/cyp/helpers/color/");
    // Buttons animate their colors, which would return in-between values
    await page.addStyleTag({ content: "* { transition: none !important; }" });
  });

  for (const [helper, property] of helpers) {
    // Buttons and links react to the pointer by default,
    // other elements need the is-hoverable modifier
    test(`has hoverable ${helper} helpers`, async ({ page }) => {
      const read = async (id) => (await styles(page, id))[property];

      for (const name of v["color-names"]) {
        const plain = `#${helper}-${name}`;
        const hoverable = `${plain}-hoverable`;
        const button = `${plain}-button`;
        const base = await read(plain);

        expect.soft(await read(hoverable)).toBe(base);

        await page.hover(button);
        const hovered = await read(button);
        await page.mouse.down();
        const active = await read(button);
        await page.mouse.up();

        expect.soft(hovered).not.toBe(base);
        expect.soft(active).not.toBe(hovered);

        await page.hover(hoverable);
        expect.soft(await read(hoverable)).toBe(hovered);
        await page.mouse.down();
        expect.soft(await read(hoverable)).toBe(active);
        await page.mouse.up();

        await page.hover(plain);
        expect.soft(await read(plain)).toBe(base);
      }
    });
  }
});
