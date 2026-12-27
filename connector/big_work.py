"""The long counting for one project, away from the line of requests.

A small project is counted at once in a thread of its own. The big ones take turns: Home asks nine questions together, and
with nine long counts side by side a small project next door would get a tenth of the engine."""

import asyncio
import contextvars
import functools
import gc
import sys
from concurrent.futures import ThreadPoolExecutor

BIG = 2000  # saved answers: about 50 questions, five AI tools and eight checks
_turns = ThreadPoolExecutor(max_workers=1, thread_name_prefix="big-project")


def size(data) -> int:
    return len((data.get("asked") or data)["runs"])


async def count(data, work_out, *args):
    """`work_out(*args)` in a thread. `data`: the loaded project it counts. `work_out` must not wait for another count."""
    if size(data) < BIG:
        return await asyncio.to_thread(work_out, *args)
    call = functools.partial(contextvars.copy_context().run, work_out, *args)
    return await asyncio.get_running_loop().run_in_executor(_turns, call)


SWITCH_SECONDS = .0005
CLEAN_UP_AFTER = (20_000, 20, 20)


def ready_to_share():
    """Once, when the engine starts: how its threads share one processor.

    Python lets a counting thread run on for 5 ms each time another one wants to go on. A small answer changes hands dozens
    of times, so next to a big count it waited seconds. And Python's search for unused objects stops everybody: over a big
    project it took a quarter of all computing. What is loaded at the start stays, so it is not searched at all."""
    sys.setswitchinterval(SWITCH_SECONDS)
    gc.collect()
    gc.freeze()
    gc.set_threshold(*CLEAN_UP_AFTER)
