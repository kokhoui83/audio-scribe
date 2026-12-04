// Starts the page: wires each part to its elements and begins refreshing.

import { initRecorder } from "./recorder.js";
import { keepRefreshing, onRefresh, refresh } from "./refresh.js";
import { initSource } from "./source.js";
import { refreshHealth } from "./status.js";
import { initLibrary, refreshJobs } from "./library.js";
import { initUpload } from "./upload.js";
import { initViewer } from "./viewer.js";

const REFRESH_EVERY_MS = 2000;

onRefresh(refreshHealth);
onRefresh(refreshJobs);
initLibrary();
initUpload();
initSource();
initRecorder();
initViewer();
refresh();
keepRefreshing(REFRESH_EVERY_MS);
