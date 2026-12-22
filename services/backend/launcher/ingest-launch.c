/* ingest-launch: the only way the worker (uid app) starts, and stops, the ingest child.
 *
 * Installed root:app 0750 with file capabilities CAP_SETUID and CAP_SETGID only. It takes no
 * options and runs no caller-chosen program:
 *   ingest-launch run KIND PAGE MEMORY_BYTES CPU_SECONDS
 *       -> drops to the ingest uid/gid for good, then execs the fixed interpreter and module with a
 *          fixed environment. KIND must be photo or plan; the numbers are validated decimals.
 *   ingest-launch kill PID
 *       -> drops the same way, then SIGKILLs PID (an integer > 1). As the ingest uid it can only
 *          signal the ingest uid's processes: the kernel enforces it.
 * Anything else exits non-zero without running anything. Static, no shell.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <grp.h>
#include <limits.h>
#include <linux/capability.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#define INGEST_ID 10001
#define PYTHON "/opt/venv/bin/python"
#define MAX_PAGE 100000ULL
#define MAX_MEMORY (64ULL << 30)
#define MAX_CPU 3600ULL
#define MAX_DIGITS 12
#define LAST_CAP 63

static char *const ENVIRONMENT[] = {
    "PATH=/opt/venv/bin:/usr/local/bin:/usr/bin:/bin",
    "INPUT_LIMITS_PATH=/shared/input-limits.json",
    "PYTHONPATH=/app",
    "PYTHONDONTWRITEBYTECODE=1",
    "PYTHONSAFEPATH=1",
    NULL,
};

static void die(const char *what)
{
    fprintf(stderr, "ingest-launch: %s\n", what);
    _exit(111);
}

/* Decimal digits only, 1..MAX_DIGITS of them, within [min, max]. */
static int parse(const char *text, unsigned long long min, unsigned long long max,
                 unsigned long long *out)
{
    unsigned long long value = 0;
    size_t length = strlen(text);

    if (length == 0 || length > MAX_DIGITS)
        return -1;
    for (size_t i = 0; i < length; i++) {
        if (text[i] < '0' || text[i] > '9')
            return -1;
        value = value * 10 + (unsigned long long)(text[i] - '0');
    }
    if (value < min || value > max)
        return -1;
    *out = value;
    return 0;
}

static void drop_everything(void)
{
    struct __user_cap_header_struct header = {_LINUX_CAPABILITY_VERSION_3, 0};
    struct __user_cap_data_struct data[2];
    uid_t real, effective, saved;
    gid_t greal, geffective, gsaved;

    if (setgroups(0, NULL) != 0 || setresgid(INGEST_ID, INGEST_ID, INGEST_ID) != 0 ||
        setresuid(INGEST_ID, INGEST_ID, INGEST_ID) != 0)
        die("cannot switch to the ingest identity");
    if (getresuid(&real, &effective, &saved) != 0 || getresgid(&greal, &geffective, &gsaved) != 0 ||
        real != INGEST_ID || effective != INGEST_ID || saved != INGEST_ID ||
        greal != INGEST_ID || geffective != INGEST_ID || gsaved != INGEST_ID)
        die("identity check failed");

    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0)
        die("cannot set no_new_privs");
    prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0);
    /* Best effort: without CAP_SETPCAP this fails, and then it does not matter: capset below
     * empties permitted and effective, and exec of a file without capabilities regains nothing. */
    for (int cap = 0; cap <= LAST_CAP; cap++)
        if (prctl(PR_CAPBSET_DROP, cap, 0, 0, 0) != 0 && errno == EINVAL)
            break;

    memset(data, 0, sizeof data);
    if (syscall(SYS_capset, &header, data) != 0)
        die("cannot drop capabilities");
    header.version = _LINUX_CAPABILITY_VERSION_3;
    if (syscall(SYS_capget, &header, data) != 0 || data[0].effective || data[0].permitted ||
        data[0].inheritable || data[1].effective || data[1].permitted || data[1].inheritable)
        die("capabilities are still there");

    /* The way back must be closed: each of these has to fail now. */
    if (setresuid(0, 0, 0) == 0 || setresgid(0, 0, 0) == 0 || setuid(0) == 0)
        die("could become root again");
}

static void close_inherited_descriptors(void)
{
    if (syscall(SYS_close_range, 3U, ~0U, 0U) != 0)
        for (int fd = 3; fd < 1024; fd++)
            close(fd);
}

static int run(char **argv)
{
    unsigned long long page, memory, cpu;

    if (strcmp(argv[2], "photo") != 0 && strcmp(argv[2], "plan") != 0)
        return 2;
    if (parse(argv[3], 0, MAX_PAGE, &page) || parse(argv[4], 1, MAX_MEMORY, &memory) ||
        parse(argv[5], 1, MAX_CPU, &cpu))
        return 2;
    drop_everything();
    close_inherited_descriptors();
    /* The caller picks the cwd: never let it onto sys.path (-P), nor the user site (-s). */
    if (chdir("/") != 0)
        die("cannot chdir to /");
    char *const child[] = {PYTHON, "-P", "-s", "-m", "app.ingest.child",
                           argv[2], argv[3], argv[4], argv[5], NULL};
    execve(PYTHON, child, ENVIRONMENT);
    die("cannot exec the interpreter");
    return 111;
}

static int stop(char **argv)
{
    unsigned long long pid;

    if (parse(argv[2], 2, INT_MAX, &pid))
        return 2;
    drop_everything();
    if (kill((pid_t)pid, SIGKILL) != 0 && errno != ESRCH) {
        fprintf(stderr, "ingest-launch: kill: %s\n", strerror(errno));
        return 1;
    }
    return 0;
}

int main(int argc, char **argv)
{
    if (argc == 6 && strcmp(argv[1], "run") == 0)
        return run(argv);
    if (argc == 3 && strcmp(argv[1], "kill") == 0)
        return stop(argv);
    fprintf(stderr, "usage: ingest-launch run KIND PAGE MEMORY CPU | ingest-launch kill PID\n");
    return 2;
}
