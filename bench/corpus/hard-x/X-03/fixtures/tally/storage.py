"""Event storage backends (D-2)."""

import json
import os


class JsonlStore:
    """JSON Lines storage: one JSON object per line, keys sorted."""

    def __init__(self, path):
        self.path = path

    def load(self):
        if not os.path.exists(self.path):
            return []
        events = []
        with open(self.path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    events.append(json.loads(line))
        return events

    def append(self, event):
        folder = os.path.dirname(self.path)
        if folder:
            os.makedirs(folder, exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False, sort_keys=True) + "\n")


STORES = {"jsonl": JsonlStore}


def make_store(fmt, path):
    return STORES[fmt](path)
