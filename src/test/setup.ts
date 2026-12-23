import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};

HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  this.removeAttribute("open");
};

Element.prototype.scrollIntoView = function scrollIntoView() {};

Range.prototype.getClientRects = function getClientRects() {
  return {
    length: 0,
    item: () => null,
    [Symbol.iterator]: Array.prototype[Symbol.iterator].bind([]),
  } as unknown as DOMRectList;
};

Range.prototype.getBoundingClientRect = function getBoundingClientRect() {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  } as DOMRect;
};
