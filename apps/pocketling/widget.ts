import { pet } from "../../packages/pet-widget/index.ts";

await pet({ name: "Pocketling", files: ["pocketling.glb"] });
await import("./app/main.ts");
