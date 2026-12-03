// .github/scripts/fetch-and-save-prices.js
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const cheerio = require('cheerio');

const SCRAPE_URL = 'https://gold.pk/';
const INVESTIFY_GOLD_URL = 'https://investify.pk/gold-rate-in-pakistan';
const INVESTIFY_SILVER_URL = 'https://investify.pk/silver-rate-in-pakistan';
const PAKGOLD_URL = 'https://pakgold.net/';
const HISTORY_FILE_PATH = path.join(process.cwd(), 'prices-history.json');
const LATEST_FILE_PATH = path.join(process.cwd(), 'data', 'prices.json');

const GRAMS_PER_TOLA = 11.6638038; // standard tola weight
const MAX_SOURCE_AGE_DAYS = 2; // reject the source if its "As on" date is older than this
const HISTORY_RETENTION_DAYS = 365; // rolling window: older entries are pruned on every run

const MONTHS = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
};

function todayInPkt() {
    // en-CA formats as YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Karachi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function daysBetween(fromIso, toIso) {
    return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86400000);
}

function parsePrice(priceString) {
    const cleaned = String(priceString).replace(/,/g, '').replace(/[^\d.]/g, '');
    if (cleaned === '') return NaN;
    return parseFloat(cleaned);
}

// "As on Thu, Dec 03 2026, 11:03 PST" -> "2026-12-03"
function parseSourceDate(text) {
    const match = String(text).match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/);
    if (!match) return null;
    const month = MONTHS[match[1].toLowerCase()];
    if (!month) return null;
    return `${match[3]}-${month}-${match[2].padStart(2, '0')}`;
}

function writeGitHubOutput(name, value) {
    if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
    }
}

async function fetchInvestifyRate(url, headers, today) {
    try {
        const res = await axios.get(url, { headers, timeout: 20000 });
        const $ = cheerio.load(res.data);
        const modMatch = res.data.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/);
        const modDate = modMatch ? modMatch[1] : null;
        if (modDate && daysBetween(modDate, today) > MAX_SOURCE_AGE_DAYS) {
            return null;
        }
        const metaDesc = $('meta[name="description"]').attr('content') || '';
        const title = $('title').text() || '';
        const match = (metaDesc + ' ' + title).match(/Rs\.?\s*([\d,]+(?:\.\d+)?)\s*(?:per\s*tola|\/\s*Tola)/i);
        if (!match) return null;
        const val = parsePrice(match[1]);
        return val > 0 ? { value: val, date: modDate || today } : null;
    } catch (err) {
        console.warn(`Failed to fetch ${url}:`, err.message);
        return null;
    }
}

async function fetchPakGoldSilver(headers) {
    try {
        const res = await axios.get(PAKGOLD_URL, { headers, timeout: 20000 });
        const $ = cheerio.load(res.data);
        const buy = parsePrice($('#vSilverLocalBuy').text());
        const sell = parsePrice($('#vSilverLocalSell').text());
        if (buy > 0 && sell > 0) return Math.round((buy + sell) / 2);
        return sell > 0 ? sell : (buy > 0 ? buy : NaN);
    } catch (err) {
        console.warn(`Failed to fetch ${PAKGOLD_URL}:`, err.message);
        return NaN;
    }
}

async function fetchAndSaveDailyPrices() {
    console.log('--- Starting daily price scrape ---');
    console.log(`Scraping URL: ${SCRAPE_URL}`);

    const requestHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
    };

    try {
        const response = await axios.get(SCRAPE_URL, {
            headers: requestHeaders,
            timeout: 30000
        });

        const $ = cheerio.load(response.data);
        console.log('HTML fetched successfully. Parsing with Cheerio...');

        // The page publishes the market timestamp as "As on Thu, Dec 03 2026, 11:03 PST".
        const asOnText = $('span:contains("As on")').first().text().replace(/\s+/g, ' ').trim();
        const sourceDate = parseSourceDate(asOnText);
        if (!sourceDate) {
            throw new Error(`Could not read the market date from the page. Found: "${asOnText}"`);
        }

        const today = todayInPkt();
        const sourceAge = daysBetween(sourceDate, today);
        console.log(`Source market date: ${sourceDate} | today (PKT): ${today} | age: ${sourceAge} day(s)`);

        if (sourceAge > MAX_SOURCE_AGE_DAYS) {
            throw new Error(
                `Source data is stale: gold.pk reports ${sourceDate}, which is ${sourceAge} days old. ` +
                `Refusing to record it as today's price.`
            );
        }

        // Bullion table rows: symbol (XAUP gold / XAGP silver) then bidding price.
        const bullion = {};
        $('.table-row').each((i, row) => {
            const symbol = $(row).find('.column15').first().text().trim().toUpperCase();
            const bidding = $(row).find('.column20').first().text().trim();
            if (symbol) bullion[symbol] = parsePrice(bidding);
        });

        let goldTola = bullion.XAUP;

        // Fallback for gold: the "24 Karat Gold Rate (1 Tola)" headline block.
        if (!(goldTola > 0)) {
            $('.single-defination').each((i, card) => {
                const label = $(card).find('p').last().text().replace(/\s+/g, ' ').trim();
                if (/(1\s*Tola)/i.test(label)) {
                    goldTola = parsePrice($(card).find('.goldratehome').first().text());
                }
            });
        }

        if (!(goldTola > 0)) {
            const invGold = await fetchInvestifyRate(INVESTIFY_GOLD_URL, requestHeaders, today);
            if (invGold) goldTola = invGold.value;
        }

        const invSilver = await fetchInvestifyRate(INVESTIFY_SILVER_URL, requestHeaders, today);
        let silverTola = invSilver ? invSilver.value : NaN;
        let silverSource = invSilver ? 'investify.pk (APGJSA)' : '';

        if (!(silverTola > 0)) {
            silverTola = await fetchPakGoldSilver(requestHeaders);
            if (silverTola > 0) silverSource = 'pakgold.net';
        }

        if (!(silverTola > 0)) {
            silverTola = bullion.XAGP;
            if (silverTola > 0) silverSource = 'gold.pk';
        }
        console.log(`Silver source: ${silverSource || 'none'} => ${silverTola}`);

        if (!(goldTola > 0)) {
            throw new Error(`Failed to scrape a valid Gold price per tola. Value: ${goldTola}`);
        }
        if (!(silverTola > 0)) {
            throw new Error(`Failed to scrape a valid Silver price per tola. Value: ${silverTola}`);
        }

        const goldGram = Math.round((goldTola / GRAMS_PER_TOLA) * 100) / 100;
        const silverGram = Math.round((silverTola / GRAMS_PER_TOLA) * 100) / 100;

        const dailyPrice = {
            date: sourceDate,
            gold: goldTola,
            silver: silverTola,
            unit: 'PKR per Tola',
            timestamp: asOnText.replace(/^As on\s*/i, '')
        };
        console.log('Scraped and processed daily price:', dailyPrice);

        // --- prices-history.json: append one entry per market date ---
        let history = [];
        if (fs.existsSync(HISTORY_FILE_PATH)) {
            const fileContent = fs.readFileSync(HISTORY_FILE_PATH, 'utf8');
            if (fileContent.trim()) {
                try {
                    history = JSON.parse(fileContent);
                } catch (parseError) {
                    console.warn('Could not parse existing history file, starting fresh:', parseError.message);
                    history = [];
                }
            }
        }

        let historyUpdated = false;
        const lastEntry = history.length > 0 ? history[history.length - 1] : null;
        if (!lastEntry || dailyPrice.date > lastEntry.date) {
            history.push(dailyPrice);
            console.log(`Appended ${dailyPrice.date} to prices-history.json.`);
            historyUpdated = true;
        } else if (
            dailyPrice.date === lastEntry.date &&
            (lastEntry.gold !== dailyPrice.gold ||
                lastEntry.silver !== dailyPrice.silver ||
                lastEntry.timestamp !== dailyPrice.timestamp)
        ) {
            history[history.length - 1] = dailyPrice;
            console.log(`Updated ${dailyPrice.date} in prices-history.json.`);
            historyUpdated = true;
        } else {
            console.log(`prices-history.json already contains ${dailyPrice.date}; no entry added.`);
        }

        // Keep the file bounded: drop anything outside the rolling retention window.
        const cutoffDate = new Date(Date.parse(dailyPrice.date) - HISTORY_RETENTION_DAYS * 86400000)
            .toISOString()
            .slice(0, 10);
        const prunedHistory = history.filter(entry => entry.date >= cutoffDate);
        if (prunedHistory.length !== history.length) {
            console.log(
                `Pruned ${history.length - prunedHistory.length} entr(ies) older than ${cutoffDate} ` +
                `(retention: ${HISTORY_RETENTION_DAYS} days).`
            );
            history = prunedHistory;
            historyUpdated = true;
        }

        if (historyUpdated) {
            fs.writeFileSync(HISTORY_FILE_PATH, JSON.stringify(history, null, 2), 'utf8');
            console.log(`prices-history.json now holds ${history.length} entr(ies): ${history[0].date} .. ${history[history.length - 1].date}`);
        }

        // --- data/prices.json: latest snapshot consumed by index4.php ---
        const latest = {
            gold_price_tola: goldTola,
            gold_price_gram: goldGram,
            silver_price_tola: silverTola,
            silver_price_gram: silverGram,
            date: sourceDate,
            source: silverSource ? `${SCRAPE_URL} + ${silverSource}` : SCRAPE_URL
        };

        let latestUpdated = false;
        const previousLatest = fs.existsSync(LATEST_FILE_PATH)
            ? JSON.parse(fs.readFileSync(LATEST_FILE_PATH, 'utf8') || '{}')
            : {};
        if (previousLatest.gold_price_tola !== latest.gold_price_tola ||
            previousLatest.silver_price_tola !== latest.silver_price_tola ||
            previousLatest.silver_price_gram !== latest.silver_price_gram ||
            previousLatest.gold_price_gram !== latest.gold_price_gram ||
            previousLatest.date !== latest.date) {
            fs.mkdirSync(path.dirname(LATEST_FILE_PATH), { recursive: true });
            fs.writeFileSync(LATEST_FILE_PATH, JSON.stringify(latest, null, 2), 'utf8');
            console.log('Updated data/prices.json:', latest);
            latestUpdated = true;
        } else {
            console.log('data/prices.json is already up to date.');
        }

        writeGitHubOutput('prices_updated', historyUpdated || latestUpdated ? 'true' : 'false');

    } catch (error) {
        console.error('An error occurred during the web scrape:', error.message);
        process.exit(1);
    }
}

fetchAndSaveDailyPrices();
