/** The tests' fake TMDB, as a process of its own for the stack run. */
import { startFakeTmdb } from "../../tests/support/fake-tmdb";

startFakeTmdb({ port: 8787, hangMs: 3000, slowMs: 1500 });
