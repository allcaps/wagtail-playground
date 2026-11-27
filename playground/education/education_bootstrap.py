import sys
from pathlib import Path

from wagtail_bootstrap import initialize as initialize_wagtail, prepare_storage_sync


def initialize(config):
    # Keep the generated learner tree separate from browser-only modules.
    source = Path(config.get("sourceDirectory") or Path(config["directory"]) / "source")
    sys.path.insert(0, str(source))
    database = Path(config["dataDirectory"]) / "db.sqlite3" if config.get("dataDirectory") else None
    return initialize_wagtail({
        **config,
        "settingsModule": "education_settings",
        "projectName": "demoproject",
        "initializeDatabase": database is None or not database.exists(),
    })
