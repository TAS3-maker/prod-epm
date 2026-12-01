import app from "./app.ts";
import { env } from "./lib/env.ts";
import { logger } from "./lib/logger.ts";

app.listen(env.PORT, () => logger.info(`eszy API on :${env.PORT}`));
