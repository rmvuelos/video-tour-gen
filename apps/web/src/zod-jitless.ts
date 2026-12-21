import { z } from 'zod'

// zod 4 probes `new Function('')` to JIT its object parsers; under our CSP (no 'unsafe-eval') the
// probe raises a violation report even though zod falls back. Import this before anything parses.
z.config({ jitless: true })
