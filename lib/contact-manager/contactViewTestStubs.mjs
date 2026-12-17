import { createElement } from "react";

export default function Link({ href, children }) {
  return createElement("a", { href }, children);
}

export function Image(props) {
  return createElement("img", { alt: props.alt || "", src: typeof props.src === "string" ? props.src : "" });
}
