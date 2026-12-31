"""Runs one Python script under a watch: it may read files of this machine, print, and make new files of data below the
folder it was started in. The first thing it tries beyond that ends it on the spot, before it is done.

Python tells an audit hook what a program is about to do, whatever the program calls it. Only the events named here
pass, so one that is new to Python ends the run as well. The hook never raises: a script could catch that. This
keeps an honest script from a mistake; it is no prison. The words refused below keep a script away from the parts of Python
that reach the watch, and `lazyel safe` is not offered for a script that names them.
"""
import sys
import traceback


def begin():
    import _thread, builtins, encodings.cp949, encodings.idna, genericpath, io, json, locale, os, re, shutil, site, stat, tempfile, types, unicodedata, warnings
    windows = os.name == "nt"
    with open(sys.argv[1], encoding="utf-8") as file:
        job = json.load(file)
    system = sys.modules["nt" if windows else "posix"]

    def watch():
        # Everything the hook uses is held here: the script can change any module, but not these.
        kind, text, raw, number, none, failed, any_failure = type, str, bytes, int, type(None), OSError, BaseException
        leave, put, start, close, status, link = os._exit, os.write, system.open, system.close, system.lstat, system.readlink
        full, final = (system._getfullpathname, system._getfinalpathname) if windows else (None, None)
        here = os.getcwd
        writing = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND | getattr(os, "O_TEMPORARY", 0)
        noting = os.O_WRONLY | os.O_APPEND | getattr(os, "O_BINARY", 0)
        data, settings, words = (re.compile(job[key], flags).search for key, flags in (("data", re.I), ("settings", re.I), ("words", 0)))
        plain, is_link = unicodedata.normalize, stat.S_ISLNK
        log, library = job["log"], tuple(os.path.realpath(path) + os.sep for path in places)
        native = frozenset(job["native"])
        quiet = frozenset(job["quiet"])
        # Never changed in place, so that whoever got hold of it could not add to it.
        mine = frozenset(job["made"])
        separator = os.sep

        def decode(path):
            return path.decode("utf-8", "surrogateescape")

        def stop(what):
            put(2, ("\nLazyel safe: %s. 여기서 멈췄다.\n" % what).encode("utf-8", "replace"))
            leave(86)

        def settled(path):
            # The place a path leads to, with every link on the way followed.
            if windows:
                path = final(path)
                return path[4:] if path[:4] == "\\\\?\\" and path[5:6] == ":" else path
            left, at, links = [part for part in path.split("/")[::-1] if part], "", 0
            while left:
                part = left.pop()
                if part == ".":
                    continue
                if part == "..":
                    at = at.rpartition("/")[0]
                    continue
                if is_link(status(at + "/" + part).st_mode):
                    links += 1
                    if links > 40:
                        stop("링크가 너무 많은 경로를 쓰려 했다")
                    to = link(at + "/" + part)
                    if to[:1] == "/":
                        at = ""
                    left.extend([one for one in to.split("/")[::-1] if one])
                else:
                    at = at + "/" + part
            return at or "/"

        def place(path):
            # Where a file of this name is or would be, or None: the folder is there, the name is a plain one.
            if windows:
                path = full(path)
            elif path[:1] != "/":
                path = here() + "/" + path
            folder, mark, name = path.rpartition(separator)
            if name in ("", ".", "..") or name[-1:] in (" ", ".") or ":" in name:
                return None
            if folder[-1:] == ":" or not folder:
                folder += separator
            try:
                folder = settled(folder)
            except failed:
                return None
            return folder.rstrip(separator) + separator + name

        root, spare = (settled(job[key]).rstrip(separator) + separator for key in ("root", "temp"))

        def there(path):
            try:
                status(path)
                return True
            except failed:
                return False

        def inside(path):
            at = path if kind(path) is text else decode(path) if kind(path) is raw else None
            at = place(at) if at else None
            # The folder for temporary files itself: `tempfile` says its name before it opens one in it.
            if at is None or not ((at + separator).startswith(spare) or (at.startswith(root) and not any_hidden(at[root.__len__():]))):
                stop("폴더 밖이나 숨은 폴더(%s)에 쓰려 했다" % (path if kind(path) is text else "?"))
            return at

        def any_hidden(rest):
            return rest[:1] == "." or separator + "." in rest

        def make(path):
            nonlocal mine
            at = inside(path)
            if at in mine or (at + separator).startswith(spare):
                return
            name = at.rpartition(separator)[2]
            if there(at):
                stop("이미 있는 파일 %s에 쓰려 했다" % name)
            if not data(name) or settings(name):
                stop("자료가 아닌 파일 %s을 만들려 했다" % name)
            # Noted before it is made, so that no way of ending the run hides it. `log` itself, not a word like it, is ours.
            note = start(log, noting)
            put(note, (at + "\n").encode("utf-8", "surrogatepass"))
            close(note)
            mine = mine | {at}

        def far(path):
            head = path[:2]
            if kind(head) is raw:
                head = head.decode("latin-1")
            return head in ("//", "\\\\", "/\\", "\\/") or path[:3] in ("\\??", b"\\??", "/??", b"/??")

        closed, lost = tuple(job["closed"]), (settled(job["home"]).rstrip(separator) + separator).lower()

        def read(path):
            if kind(path) in (number, none):
                return
            if kind(path) not in (text, raw):
                stop("읽을 수 없는 꼴의 경로를 열려 했다")
            if far(path):
                stop("다른 컴퓨터나 장치의 경로를 열려 했다")
            path = path if kind(path) is text else decode(path)
            at = place(path) or path
            # Either letter case opens the same folder on the usual disks of macOS and Windows.
            if (at + separator).lower().startswith(lost) and not (at + separator).startswith(spare):
                stop("라젤의 기록을 열려 했다")
            if closed:
                named = plain("NFC", at).lower().replace("\\", "/")
                for one in closed:
                    if one in named + "/":
                        stop("보호하기로 한 자료를 열려 했다")

        # `args` may come from the script itself (`sys.audit`): nothing in it is compared before its kind is known, as a
        # comparison of an object of the script runs the script.
        def judge(event, args):
            if event in quiet:
                return
            if event == "open":
                path, mode, flags = args
                if path is log:
                    return
                if kind(path) is number:
                    return
                read(path)
                # One that is not there yet has no place to follow, and nothing in it to read.
                if path[-4:] in (".pyc", b".pyc") and there(path) and not at_home(path):
                    stop("미리 바꿔 둔 파이썬 파일을 읽으려 했다")
                if kind(flags) is not number or flags & writing:
                    # A path from the top: `os.open` can be handed the folder a relative one starts in.
                    if mode is None and (kind(path) is not text or not (path[1:2] == ":" if windows else path[:1] == "/")):
                        stop("시작 폴더를 알 수 없는 경로에 쓰려 했다")
                    make(path)
            elif event in ("os.listdir", "os.scandir", "os.chdir"):
                read(args[0])
            elif event == "os.mkdir":
                if kind(args[2]) is not number or args[2] != -1:
                    stop("시작 폴더를 알 수 없는 경로에 폴더를 만들려 했다")
                read(args[0])
                # One that is there already is not made again.
                if not (kind(args[0]) is text and there(args[0])):
                    inside(args[0])
            elif event in ("os.remove", "os.rmdir", "os.chmod", "os.truncate"):
                if kind(args[0]) is number and event == "os.truncate":
                    return
                at = place(args[0]) if kind(args[0]) is text and (event == "os.truncate" or (kind(args[-1]) is number and args[-1] == -1)) else None
                if at is None or not ((at in mine and at.startswith(root)) or at.startswith(spare)):
                    stop("이 실행이 만들지 않은 것을 지우거나 고치려 했다")
            elif event == "os.add_dll_directory":
                if kind(args[0]) is not text or not at_home(args[0]):
                    stop("모르는 폴더의 부품을 부르려 했다")
            elif event == "import":
                name, path = args[0], args[1]
                if path is not None and (kind(path) is not text or (path[-4:].lower() in (".pyd", ".dll") or path[-3:] == ".so" or path[-6:] == ".dylib")):
                    if kind(path) is not text or kind(name) is not text or not at_home(path) or name.partition(".")[0] not in native:
                        stop("허락된 목록에 없는 부품 %s을 부르려 했다" % (name if kind(name) is text else "?"))
            elif event == "compile":
                source, name = args
                # A file of the library is trusted. What the library puts together itself (a namedtuple, a dataclass) names
                # no file, and a script that asks for that by itself says one of the words.
                name = decode(name) if kind(name) is raw else name
                if kind(name) is not text or not (separator in name or name[-3:] == ".py") or at_home(name):
                    return
                check(source)
            else:
                stop("허락된 목록에 없는 일(%s)을 하려 했다" % event)

        def check(source):
            source = source.decode("utf-8", "replace") if kind(source) is raw else source
            found = words(plain("NFKC", source)) if kind(source) is text else None
            if found:
                stop("안전 실행에서 쓸 수 없는 말 %s이 있다" % found.group())

        def at_home(path):
            try:
                return settled(path if kind(path) is text else decode(path)).startswith(library)
            except failed:
                return False

        def hook(event, args):
            try:
                judge(event, args)
            except any_failure:
                leave(86)

        return hook, check

    def doors():
        # Stand where the script can take them apart, so they hold copies of their own and nothing of the hook's.
        kind, text, raw, number, failed, leave, put, decode = type, str, bytes, int, OSError, os._exit, os.write, system.fspath
        library, real, separator = tuple(os.path.realpath(path) + os.sep for path in places), os.path.realpath, os.sep

        def stop(what):
            put(2, ("\nLazyel safe: %s. 여기서 멈췄다.\n" % what).encode("utf-8", "replace"))
            leave(86)

        def near(call):
            def asked(*args, **options):
                path = args[0] if args else options.get("path")
                if kind(path) not in (text, raw, number):
                    path = decode(path)
                    args = (path, *args[1:]) if args else args
                if kind(path) is not number and (path[:2] in ("//", "\\\\", "/\\", "\\/", b"//", b"\\\\", b"/\\", b"\\/") or path[:3] in ("\\??", b"\\??", "/??", b"/??")):
                    stop("다른 컴퓨터나 장치의 경로를 보려 했다")
                return call(*args, **options)
            return asked

        def never(*args, **options):
            stop("안전 실행에서 쓸 수 없는 일을 하려 했다")

        def cached(call):
            # A module beside the script is read from its text, never from what an earlier run left in `__pycache__`.
            def asked(path, *args, **options):
                if not (real(path) + separator).startswith(library):
                    raise NotImplementedError
                return call(path, *args, **options)
            return asked
        return near, never, cached

    places = {sys.prefix, sys.base_prefix, sys.exec_prefix, sys.base_exec_prefix, site.getusersitepackages(), *site.getsitepackages()}
    hook, check = watch()
    near, never, cached = doors()
    # No finalizer of the script may run while the hook is at work, with the hook in reach on the stack.
    import gc, string
    gc.disable()
    string.Formatter.get_field = never
    check(job["code"])
    # What only looks at a file tells no hook. A name of another machine is refused here.
    import ntpath, posixpath
    for name in ("stat", "lstat", "access", "readlink", "_path_exists", "_path_lexists", "_path_isfile", "_path_isdir", "_path_islink", "_path_isjunction", "_path_isdevdrive", "_getfinalpathname", "_findfirstfile", "_getvolumepathname", "statvfs", "pathconf"):
        original = getattr(system, name, None)
        if original is None:
            continue
        asked = near(original)
        for group in (os.supports_dir_fd, os.supports_effective_ids, os.supports_fd, os.supports_follow_symlinks):
            if original in group:
                group.add(asked)
        for module in (system, os, os.path, ntpath, posixpath, genericpath):
            for key, value in list(vars(module).items()):
                if value is original:
                    setattr(module, key, asked)
    for name in ("mkfifo", "mknod"):
        for module in (system, os):
            if hasattr(module, name):
                setattr(module, name, never)
    # Parts of the library that reach memory, other programs or this watch. They answer as if they were not installed.
    from importlib import _bootstrap_external as loader
    loader.cache_from_source = cached(loader.cache_from_source)
    # A temporary folder is taken away by whole paths, which the hook can place.
    shutil._use_fd_functions = False
    tempfile.tempdir = job["temp"]
    sys.path_hooks[:] = [one for one in sys.path_hooks if getattr(one, "__name__", "") != "zipimporter"]
    sys.path_importer_cache.clear()
    for name in job["absent"]:
        sys.modules[name] = None
    # pandas imports ctypes for a clipboard, and `platform` the starter of programs. They get names, and nothing behind them.
    class Absent:
        def __init__(self, *given, **named):
            raise ImportError("ctypes", name="_ctypes")
    for name in ("ctypes", "_posixsubprocess"):
        empty = sys.modules[name] = types.ModuleType(name)
        empty.__getattr__ = lambda key: Absent if key[:2] != "__" else (_ for _ in ()).throw(AttributeError(key))
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(line_buffering=True, **({"encoding": "utf-8"} if job["utf8"] else {}))
    source = job["code"].encode("utf-8")
    name = job["file"]
    sys.path[0] = job["folder"]
    if windows:
        # Asks the PC once for its name and version, which pandas looks at; the answer is kept.
        import platform
        platform.uname()
    main = types.ModuleType("__main__")
    main.__builtins__ = builtins
    if name != "<string>":
        main.__file__ = name
    sys.modules["__main__"] = main
    absent = frozenset(job["absent"])
    # Gone from here on: the caller knows by it that the watch stood before the script began.
    os.remove(sys.argv[1])
    del sys.argv[1:]
    sys.addaudithook(hook)
    sys.argv[:] = job["argv"]
    return source, name, main.__dict__, absent


def go():
    source, name, names, absent = begin()
    try:
        exec(compile(source, name, "exec", dont_inherit=True), names)
    except ImportError as error:
        if (error.name or "").partition(".")[0] in absent or error.name in absent:
            print("Lazyel safe: 안전 실행에서 쓸 수 없는 부품 %s을 부르려 했다. 여기서 멈췄다." % error.name, file=sys.stderr)
            sys.exit(86)
        shown(error)
    except Exception as error:
        shown(error)


def shown(error):
    # Only the part of the script itself: the lines of this file hold words the watch refuses.
    error.__traceback__ = error.__traceback__ and error.__traceback__.tb_next
    traceback.print_exception(error)
    sys.exit(1)


go()
