"""
Import shim: lets the *unmodified* avrae source tree import without the Discord/DB/network stack.

Third-party modules that avrae imports at module scope but which automation never actually uses at runtime
(disnake, motor, pymongo, aiohttp, redis, boto, ...) are replaced with permissive stub modules.
`disnake.Embed` and a few other things that automation does touch get a real, minimal implementation.
"""
import importlib.abc
import importlib.machinery
import sys
import types

STUBBED_ROOTS = {
    "disnake", "motor", "pymongo", "bson", "aiohttp", "aiobotocore", "botocore", "boto3", "redis",
    "ddtrace", "launchdarkly", "ldclient", "PIL", "gspread", "rapidfuzz", "confluent_kafka", "markdownify",
    "psutil", "jwt", "meteor", "meteor_client", "MeteorClient", "aioredis", "pkg_resources", "dbl", "sentry_sdk", "numpy",
    "pymongo_inmemory", "httpx", "requests", "google", "oauth2client", "msgpack",
    "automation_common", "pydantic",
}

# Stubbed even when a real copy is installed, so desktop tests exercise the same import graph as the browser.
# automation_common only validates homebrew uploads, which never happens here.
# pydantic is also used at runtime, so avrae_shim_real has the two parts that are needed: BaseModel for CombatOptions and
# the settings classes, and parse_obj_as for the bestiary importer (it passes the attacks through without validating).
FORCE_STUB = {"automation_common", "pydantic"}


class _Meta(type):
    """Class attribute access (`disnake.ui.View`) yields another permissive stub class."""

    def __getattr__(cls, item):
        if item.startswith("__") and item.endswith("__"):
            raise AttributeError(item)
        new = _Meta(item, (_Anything, Exception), {})
        setattr(cls, item, new)
        return new


class _Anything:
    """A permissive placeholder: callable, subscriptable, subclassable, attribute-accessible."""

    def __init__(self, *args, **kwargs):
        pass

    def __call__(self, *args, **kwargs):
        # decorator-friendly: @foo(...) returns identity decorator, @foo returns the function itself
        if len(args) == 1 and callable(args[0]) and not kwargs:
            return args[0]
        return _Anything()

    def __getattr__(self, item):
        if item.startswith("__") and item.endswith("__"):
            raise AttributeError(item)
        return _Anything()

    def __class_getitem__(cls, item):
        return cls

    def __iter__(self):
        return iter(())

    def __bool__(self):
        return False

    def __or__(self, other):
        return self

    __ror__ = __or__


class _StubModule(types.ModuleType):
    __path__ = []  # lets `import disnake.ext.commands` resolve as a package

    def __getattr__(self, item):
        if item.startswith("__") and item.endswith("__"):
            raise AttributeError(item)
        # a *class* so `class Foo(disnake.Something)` and `except disnake.HTTPException` both work
        cls = _Meta(item, (_Anything, Exception), {})
        setattr(self, item, cls)
        return cls


class _ForcedStubFinder(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split(".")[0] in FORCE_STUB:
            return _FINDER.find_spec(fullname, path, target)
        return None


class _StubFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split(".")[0] in STUBBED_ROOTS:
            return importlib.machinery.ModuleSpec(fullname, self, is_package=True)
        return None

    def create_module(self, spec):
        mod = _StubModule(spec.name)
        for attr, value in _real_overrides().get(spec.name, {}).items():
            setattr(mod, attr, value)
        return mod

    def exec_module(self, module):
        pass


_FINDER = _StubFinder()


def install_ast_compat():
    """
    draconic (avrae's scripting engine) still references ast.Num/Str/Bytes/NameConstant/Ellipsis, which Python 3.14
    removed (Pyodide >= 314 ships 3.14). Re-create them as thin aliases of ast.Constant with the old isinstance()
    semantics, so draconic runs unmodified on any Python.
    """
    import ast
    import warnings

    def _make(name, accepted, excluded=()):
        class _Meta(type):
            def __instancecheck__(cls, inst):
                return (
                    isinstance(inst, ast.Constant)
                    and isinstance(inst.value, accepted)
                    and not isinstance(inst.value, excluded)
                )

        return _Meta(name, (ast.Constant,), {})

    legacy = {
        "Num": lambda: _make("Num", (int, float, complex), (bool,)),
        "Str": lambda: _make("Str", (str,)),
        "Bytes": lambda: _make("Bytes", (bytes,)),
        "NameConstant": lambda: _make("NameConstant", (bool, type(None))),
        "Ellipsis": lambda: _make("Ellipsis", (type(...),)),
    }
    for name, factory in legacy.items():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            if hasattr(ast, name):
                continue
        setattr(ast, name, factory())


def install():
    import warnings

    warnings.filterwarnings("ignore", category=SyntaxWarning)  # draconic has a 'return' in 'finally' (3.14 warns)
    install_ast_compat()
    install_first_party_stubs()
    if not any(isinstance(f, _StubFinder) for f in sys.meta_path):
        sys.meta_path.append(_StubFinder())  # appended: real packages (if present) still win
        sys.meta_path.insert(0, _ForcedStubFinder())


# First-party Discord cogs/UI modules: these are bot command handlers, never needed to *run* automation.
# name -> attributes that other avrae modules import from them.
STUBBED_FIRST_PARTY = {
    "cogs5e.initiative.cog": ["InitTracker"],
}


def install_first_party_stubs():
    for name, attrs in STUBBED_FIRST_PARTY.items():
        mod = types.ModuleType(name)
        for attr in attrs:
            setattr(mod, attr, _Meta(attr, (_Anything,), {}))
        mod.__getattr__ = lambda item: _Meta(item, (_Anything,), {})
        sys.modules[name] = mod


def _real_overrides():
    from avrae_shim_real import (
        BadArgument, BaseModel, ButtonStyle, Embed, ExpectedClosingQuoteError, StringView, escape_markdown, parse_obj_as,
    )

    return {
        "disnake": {"ButtonStyle": ButtonStyle, "Embed": Embed},
        "disnake.utils": {"escape_markdown": escape_markdown},
        "disnake.ext.commands": {"BadArgument": BadArgument, "ExpectedClosingQuoteError": ExpectedClosingQuoteError},
        "disnake.ext.commands.view": {"StringView": StringView},
        "pydantic": {"BaseModel": BaseModel, "parse_obj_as": parse_obj_as},
    }
