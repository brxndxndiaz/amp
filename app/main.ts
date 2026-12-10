/**
 * amp's entry point: mounts the app (app/ui/App.svelte) in place of the page's
 * placeholder. Everything else lives in its own module: the decks (app/deck), the
 * mixer (app/mix), the library (app/library), rooms (app/room), controllers
 * (app/midi), effects (app/fx), and how they're wired together (app/core).
 */
import { mount } from "svelte";
import App from "./ui/App.svelte";
import "./styles/app.css";

const target = document.querySelector<HTMLElement>("#app")!;
target.replaceChildren();
mount(App, { target });
