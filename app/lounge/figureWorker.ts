// @ts-nocheck
// Builds people's bodies off the page's thread (see figure.ts): one message per outfit, answered with its arrays.
import { outfitNow, figuresReady } from "./figureBuild";
self.onmessage = async (e) => {
  await figuresReady;
  const { id, buildName, topKind, botKind, hands } = e.data;
  const { value, transfer } = outfitNow(buildName, topKind, botKind, hands);
  self.postMessage({ id, value }, transfer);
};
