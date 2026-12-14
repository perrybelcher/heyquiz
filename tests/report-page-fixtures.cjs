// Adapt synthetic catalogs for browser tests that exercise races and server outages.
const { contactPage, contactResultOptions, contactCategoryOptions, filterContacts } = require("../lib/contact-filters.ts");
const { contactContextOptions, contactContextExport } = require("../lib/contact-context.ts");
const { contactsCsv, contactExportRows } = require("../lib/contacts.ts");
module.exports = function directoryFixture(route, payload, status = 200) {
  const request = route.request().postDataJSON();
  if (request.view !== "directory") return route.continue();
  if (status !== 200 || !payload.contextByResponse) return route.fulfill({ status, json: payload });
  const { contacts, contextByResponse: contexts, answerCohort } = payload;
  const matches = filterContacts(contacts, { ...request.filters, query: request.query }, contexts, answerCohort, request);
  if (request.csv) {
    const data = contactExportRows(matches).map((row, i) => ({...row, ...contactContextExport(matches[i], contexts)}));
    return route.fulfill({ contentType: "text/csv", body: contactsCsv(data) });
  }
  const page = contactPage(matches, request.page);
  const visible = new Set(page.rows.map(r => r.id));
  return route.fulfill({ json: { ...page, total: contacts.length, matching: matches.length,
    optedIn: contacts.filter(row => row.contact.marketingConsent).length,
    contexts: Object.fromEntries([...visible].map(id => [id, contexts[id]])),
    answerCohort: { ...answerCohort, matchingIds: answerCohort.matchingIds.filter(id => visible.has(id)) },
    resultOptions: contactResultOptions(contacts), categoryOptions: contactCategoryOptions(contacts),
    sourceOptions: contactContextOptions(contacts, contexts, "source"), campaignOptions: contactContextOptions(contacts, contexts, "campaign"),
  } });
};
