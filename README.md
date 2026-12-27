# VIIT voice attendance planner

A VIIT dashboard with a Sarvam AI voice interface. Check the daily register, review each subject and try different attendance scenarios before deciding how to plan the week.

## How it fits together

| Part | Responsibility |
| --- | --- |
| [Web app](public/) | Daily register, subject search, calendar and projections |
| [Speech input](api/stt.js) | Converts a spoken request to text |
| [Speech output](api/tts.js) | Produces spoken feedback |
| [Shared logic](lib/) | Supporting logic used by this edition |

The planner uses seven periods for batches 23–25 and eight for batch 26. **Unmarked** periods are shown separately from absences. Changing a period in a simulation leaves official records unchanged.

## Voice checks

Configure `SARVAM_API_KEY` on the server for speech features. Use fictional examples when testing recognition and avoid speaking personal information into a shared device. Run `npm run test:normalize` to check how input is normalised.

## Local development

Use **Node.js 20+** and npm. Install dependencies with `npm ci`. Copy `.env.example` to `.env.local` and use only approved test settings. Keep secrets out of version control.

Run `npm run dev` and open [localhost:8080](http://localhost:8080). For UI changes, check the [design notes](DESIGN.md) and [screenshots](screenshots/). The Vercel settings are in [vercel.json](vercel.json).

## Data handling

Only use records you are authorised to view. Keep student details out of screenshots, logs and issues. Use synthetic data for demos. Confirm access controls and data retention with the institution before connecting a live portal.

Built by Sakkuru Bhomic.
