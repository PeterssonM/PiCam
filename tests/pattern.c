#include <fcntl.h>
#include <linux/v4l2-controls.h>
#include <linux/videodev2.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>
int main(int c, char **v) {
  int f = open(v[1], O_RDWR); if (f < 0) { perror("open"); return 1; }
  int n = c > 4 ? atoi(v[4]) : 1, p = c > 5 ? atoi(v[5]) : 1000;
  while (n--) {
    struct v4l2_control x = { V4L2_CID_TEST_PATTERN, atoi(v[2]) };
    if (ioctl(f, VIDIOC_S_CTRL, &x)) { perror("set"); return 1; }
    struct timespec t; clock_gettime(CLOCK_BOOTTIME, &t); printf("%.3f\n", t.tv_sec + t.tv_nsec / 1e9); fflush(stdout);
    usleep(atoi(v[3]) * 1000); x.value = 0; ioctl(f, VIDIOC_S_CTRL, &x); usleep(p * 1000);
  }
}
