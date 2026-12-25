import { pet } from "../../packages/pet-widget/index.ts";

await pet({ name: "Ferris", files: ["ferris.glb"], keys: { 2: "Wave", 3: "Scuttle", 4: "Snap Claws", 5: "Hop", 6: "Sleep" } });
await import("./app/main.ts");
