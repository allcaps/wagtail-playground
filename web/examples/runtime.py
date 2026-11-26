import json
import sys

import pyodide
from pyodide.code import eval_code_async


def runtime_info():
    return json.dumps({"python": sys.version, "pyodide": pyodide.__version__})


async def execute_example(execution_json):
    execution = json.loads(execution_json)
    namespace = {"input": execution["input"], "__name__": "__main__"}
    result = await eval_code_async(execution["code"], globals=namespace)
    return json.dumps({"result": repr(result)})
