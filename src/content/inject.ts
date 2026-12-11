import { detectDocument } from "../detectors/detect.js";
import type { DetectContext, DetectionResult } from "../detectors/detect.js";

declare global {
  // The injected page-world bridge used by the service worker.
  // eslint-disable-next-line no-var
  var __purqiekDetect: ((context: DetectContext) => DetectionResult) | undefined;
}

globalThis.__purqiekDetect = (context: DetectContext): DetectionResult => detectDocument(document, context);
