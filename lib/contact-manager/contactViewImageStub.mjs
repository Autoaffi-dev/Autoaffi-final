import { createElement } from "react";

export default function Image(props) {
  return createElement("img", { alt: props.alt || "", src: typeof props.src === "string" ? props.src : "" });
}
