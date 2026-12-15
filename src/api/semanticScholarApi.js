import { postToServer } from './serverApi.js';
const SEMANTIC_SCHOLAR_FB_URL = import.meta.env.VITE_SEMANTIC_SCHOLAR_FB_URL;
const MAX_BUSY_ATTEMPTS = 4;
let pending = Promise.resolve();

async function fetchSemanticScholarData(query, offset = 0, limit = 100) {
    if (!query) return { total: 0, data: [] };

    try {
        const fields = 'paperId,title,authors,year,citationCount,referenceCount,isOpenAccess,venue,abstract,url,fieldsOfStudy,externalIds';
        const sanitizedQuery = sanitizeForSemanticScholar(query);

        async function requestWithRetry() {
            for (let attempt = 1; ; attempt += 1) {
                try {
                    const response = await postToServer(SEMANTIC_SCHOLAR_FB_URL, { query: sanitizedQuery, limit, offset, fields });
                    const data = await response.json();
                    await new Promise(r => setTimeout(r, 200));
                    return data;
                } catch (error) {
                    // 400 "not available": the end of the results, so return none
                    if (error.status === 400 && /not available/i.test(error.message)) {
                        console.warn(`Semantic Scholar: Requested offset ${offset} with limit ${limit} is not available. Returning empty results.`);
                        return { total: 0, data: [] };
                    }
                    const isBusy = error.status === 429 || /Too Many Requests/i.test(error.message);
                    if (!isBusy || error.noRetry || attempt >= MAX_BUSY_ATTEMPTS) throw error;
                    await new Promise(r => setTimeout(r, 2000 * attempt));
                }
            }
        }

        // One request at a time. A failed request must not stop the ones after it.
        pending = pending.catch(() => {}).then(requestWithRetry);
        return await pending;
    } catch (error) {
        console.error('Semantic Scholar API error:', error);
        throw error;
    }
}

// Make complex boolean queries acceptable for Semantic Scholar
function sanitizeForSemanticScholar(raw) {
    if (!raw) return '';
    let q = String(raw);
    // Normalize whitespace and remove newlines
    q = q.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    // Remove parentheses 
    q = q.replace(/[()]/g, ' ');
    // Uppercase boolean operators
    q = q.replace(/\s+or\s+/gi, ' OR ').replace(/\s+and\s+/gi, ' AND ').replace(/\s+not\s+/gi, ' AND NOT ');
    // Remove commas inside quoted phrases 
    q = q.replace(/"([^"]+)"/g, (m, p1) => `"${p1.replace(/,/g, ' ')}"`);
    // Collapse multiple spaces again after punctuation changes
    q = q.replace(/\s+/g, ' ').trim();
    // If query is extremely long, trim OR lists per AND segment to first 6 terms
    const MAX_TERMS_PER_GROUP = 6;
    const andGroups = q.split(/\s+AND\s+/);
    const trimmedGroups = andGroups.map(group => {
        const parts = group.split(/\s+OR\s+/);
        if (parts.length > MAX_TERMS_PER_GROUP) {
            return parts.slice(0, MAX_TERMS_PER_GROUP).join(' OR ');
        }
        return group;
    });
    q = trimmedGroups.join(' AND ');
    // Final cleanup
    q = q.replace(/\s+/g, ' ').trim();
    return q;
}

/**
 * Get total count of results from Semantic Scholar
 */
export async function getSemanticScholarCount(query) {
    try {
        const data = await fetchSemanticScholarData(query, 0, 1);
        return data.total || 0;
    } catch (error) {
        console.error('Error getting Semantic Scholar count:', error);
        return 'N/A';
    }
}

/**
 * Search Semantic Scholar and return formatted results
 */
export async function searchSemanticScholar(query, limit = 100, offset = 0) {
    try {
        const data = await fetchSemanticScholarData(query, offset, limit);
        
        return {
            total: data.total || 0,
            data: (data.data || []).map(item => ({
                title: item.title,
                authors: Array.isArray(item.authors) ? item.authors.map(a => ({ name: a.name })) : [],
                year: item.year,
                venue: item.venue || '',
                abstract: item.abstract,
                url: item.url,
                citationCount: item.citationCount || 0,
                referenceCount: item.referenceCount || 0,
                isOpenAccess: item.isOpenAccess || false,
                fieldsOfStudy: item.fieldsOfStudy || [],
                doi: item.externalIds?.best?.DOI || item.externalIds?.DOI,
                pmid: item.externalIds?.best?.PubMed || item.externalIds?.PubMed,
                sourceDB: 'semanticScholar',
                uniqueId: `semantic_${item.paperId}`
            }))
        };
    } catch (error) {
        // Don't log as error if it's just "not available" (expected when reaching end of results)
        if (error.message && /not available/i.test(error.message)) {
            console.log(`Semantic Scholar: No more results available at offset ${offset}`);
            return { total: 0, data: [] };
        }
        console.error('Error searching Semantic Scholar:', error);
        return { total: 0, data: [] };
    }
}