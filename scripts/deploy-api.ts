// Deploys the bundled API with SAM and passes the current commit so GET /health can report it.
import { execSync } from "node:child_process";

const sha = execSync("git rev-parse --short HEAD").toString().trim();
const origin = process.env.ALLOWED_ORIGIN ?? "https://main.d1i5k9uisd1jns.amplifyapp.com";
execSync(`sam deploy --parameter-overrides GitSha=${sha} AllowedOrigin=${origin}`, { cwd: "api", stdio: "inherit" });
