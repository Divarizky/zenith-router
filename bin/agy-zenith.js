#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { runAgyWrapper } from "../src/cli/agyWrapper.js";

process.exitCode = await runAgyWrapper(process.argv.slice(2));
