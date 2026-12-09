"""Run the face worker as its own process: python worker.py"""

import logging

from app.main import init_app_state
from app.worker import run_forever

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    init_app_state()
    run_forever()
