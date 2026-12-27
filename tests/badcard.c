#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/statvfs.h>
#include <time.h>
#include <unistd.h>

static int asked(const char *name)
{
	const char *f = getenv(name);
	return f && !access(f, F_OK);
}
static void slow(void)
{
	const char *ms = getenv("SLOW_MS");
	if (ms)
		usleep(atoi(ms) * 1000);
}
int fsync(int f)
{
	static int (*real)(int);
	if (!real)
		real = dlsym(RTLD_NEXT, "fsync");
	slow();
	return real(f);
}
int fdatasync(int f)
{
	static int (*real)(int);
	if (!real)
		real = dlsym(RTLD_NEXT, "fdatasync");
	slow();
	if (asked("BAD_SYNC")) {
		unlink(getenv("BAD_SYNC"));
		errno = EIO;
		return -1;
	}
	return real(f);
}
int statvfs(const char *path, struct statvfs *s)
{
	static int (*real)(const char *, struct statvfs *);
	if (!real)
		real = dlsym(RTLD_NEXT, "statvfs");
	if (asked("BAD_DISK")) {
		errno = EIO;
		return -1;
	}
	return real(path, s);
}
ssize_t sendto(int s, const void *b, size_t n, int flags, const struct sockaddr *to, socklen_t size)
{
	static ssize_t (*real)(int, const void *, size_t, int, const struct sockaddr *, socklen_t);
	const char *f = getenv("DOG");
	if (!real)
		real = dlsym(RTLD_NEXT, "sendto");
	if (f && n >= 8 && !memcmp(b, "WATCHDOG", 8)) {
		struct timespec t;
		FILE *out = fopen(f, "a");
		clock_gettime(CLOCK_BOOTTIME, &t);
		if (out) {
			fprintf(out, "%ld.%03ld\n", (long)t.tv_sec, t.tv_nsec / 1000000);
			fclose(out);
		}
		return n;
	}
	return real(s, b, n, flags, to, size);
}
