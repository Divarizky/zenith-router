#!/usr/bin/env node
import { runAgyWrapper } from "../src/cli/agyWrapper.js";

process.exitCode = await runAgyWrapper(process.argv.slice(2));
