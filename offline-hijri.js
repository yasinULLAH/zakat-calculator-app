/*
 * Offline Hijri date fallback.
 *
 * The app normally asks api.aladhan.com for Hijri <-> Gregorian conversion.
 * When the device is offline (or that service is unavailable) this script
 * transparently computes the date on-device using the ICU Umm al-Qura
 * calendar that ships with Android WebView, Electron/Chromium and modern
 * desktop browsers. Results are cached exactly where the app expects them,
 * so the Hijri age page and the Zakat anniversary reminder keep working
 * with no internet connection.
 */
(function () {
    'use strict';

    if (typeof Intl === 'undefined' || typeof window === 'undefined') {
        return;
    }

    var formatter = null;
    var calendars = ['islamic-umalqura', 'islamic'];
    for (var i = 0; i < calendars.length && !formatter; i++) {
        try {
            formatter = new Intl.DateTimeFormat('en-u-ca-' + calendars[i], {
                day: 'numeric',
                month: 'numeric',
                year: 'numeric',
                timeZone: 'UTC'
            });
            // Verify that the runtime really supports the calendar.
            formatter.format(new Date(Date.UTC(2024, 0, 1)));
        } catch (error) {
            formatter = null;
        }
    }

    if (!formatter) {
        return;
    }

    function hijriParts(date) {
        var parts;
        var values = {};
        try {
            parts = formatter.formatToParts(date);
        } catch (error) {
            parts = null;
        }
        if (parts) {
            parts.forEach(function (part) {
                if (part.type === 'day' || part.type === 'month' || part.type === 'year') {
                    values[part.type] = parseInt(part.value, 10);
                }
            });
        }
        if (!values.day || !values.month || !values.year) {
            // Fallback for engines that do not implement formatToParts().
            var match = formatter.format(date).match(/(\d+)\D+(\d+)\D+(\d+)/);
            if (match) {
                values.day = parseInt(match[1], 10);
                values.month = parseInt(match[2], 10);
                values.year = parseInt(match[3], 10);
            }
        }
        return values.day && values.month && values.year ? values : null;
    }

    function gregorianToHijri(gregorianDateString) {
        var date = new Date(String(gregorianDateString) + 'T12:00:00Z');
        if (isNaN(date.getTime())) {
            return null;
        }
        var parts = hijriParts(date);
        if (!parts) {
            return null;
        }
        return parts.day + '-' + parts.month + '-' + parts.year;
    }

    function hijriToGregorian(islamicDateString) {
        var bits = String(islamicDateString).split('-').map(Number);
        if (bits.length !== 3 || bits.some(function (n) { return !isFinite(n) || n <= 0; })) {
            return null;
        }
        var day = bits[0];
        var month = bits[1];
        var year = bits[2];

        // Approximate conversion, then walk to the exact Umm al-Qura day.
        var epoch = Date.UTC(622, 6, 19, 12);
        var days = ((year - 1) * 354.36708) + ((month - 1) * 29.530588) + (day - 1);
        var estimate = epoch + (days * 86400000);

        for (var offset = -60; offset <= 60; offset++) {
            var candidate = new Date(estimate + (offset * 86400000));
            var parts = hijriParts(candidate);
            if (parts && parts.day === day && parts.month === month && parts.year === year) {
                return candidate.toISOString().slice(0, 10);
            }
        }
        return null;
    }

    function addCache(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (error) {
            /* Storage may be unavailable in private mode; the result is still returned. */
        }
    }

    function patchConversion(functionName, cachePrefix, compute) {
        var original = window[functionName];
        if (typeof original !== 'function') {
            return;
        }
        window[functionName] = async function (input) {
            try {
                var online = await Promise.race([
                    original.apply(this, arguments),
                    new Promise(function (resolve) {
                        setTimeout(function () { resolve(null); }, 4000);
                    })
                ]);
                if (online) {
                    return online;
                }
            } catch (error) {
                /* Network/API failure: fall through to the on-device calendar. */
            }
            var fallback = compute(input);
            if (fallback) {
                addCache(cachePrefix + input, fallback);
            }
            return fallback;
        };
    }

    patchConversion('getIslamicDateFromGregorian', 'islamicDate_', gregorianToHijri);
    patchConversion('getGregorianDateFromIslamic', 'gregorianDate_from_islamic_', hijriToGregorian);
})();
