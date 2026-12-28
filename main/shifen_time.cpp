#include "shifen_time.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <sys/time.h>

namespace {
const char *s_source = "unset";
}

static void set_system_time_from_tm(const struct tm &value)
{
    // Time zone is pinned to UTC so mktime() is a pure calendar conversion and
    // the device never depends on a configured locale.
    setenv("TZ", "UTC0", 1);
    tzset();
    struct tm copy = value;
    copy.tm_isdst = 0;
    const time_t seconds = mktime(&copy);
    if (seconds < 0) {
        return;
    }
    struct timeval tv = {};
    tv.tv_sec = seconds;
    tv.tv_usec = 0;
    settimeofday(&tv, nullptr);
}

void shifen_time_set_from_fields(int year, int month, int day, int hour,
                                 int minute, int second)
{
    struct tm value = {};
    value.tm_year = year - 1900;
    value.tm_mon = month - 1;
    value.tm_mday = day;
    value.tm_hour = hour;
    value.tm_min = minute;
    value.tm_sec = second;
    set_system_time_from_tm(value);
    s_source = "rtc";
}

void shifen_time_use_build_timestamp()
{
    static const char month_names[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
    char month[4] = {};
    int day = 1;
    int year = 2026;
    int hour = 0;
    int minute = 0;
    int second = 0;
    const char *date = __DATE__;
    const char *time = __TIME__;
    if (std::sscanf(date, "%3s %d %d", month, &day, &year) == 3 &&
        std::sscanf(time, "%d:%d:%d", &hour, &minute, &second) == 3) {
        const char *found = std::strstr(month_names, month);
        const int month_index = found != nullptr ? static_cast<int>((found - month_names) / 3) : 0;
        shifen_time_set_from_fields(year, month_index + 1, day, hour, minute, second);
        s_source = "build-timestamp";
    }
}

int64_t shifen_now_ms()
{
    struct timeval tv = {};
    gettimeofday(&tv, nullptr);
    return static_cast<int64_t>(tv.tv_sec) * 1000LL + tv.tv_usec / 1000LL;
}

const char *shifen_time_source()
{
    return s_source;
}
