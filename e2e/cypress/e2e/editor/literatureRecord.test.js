beforeEach(() => {
  cy.loginAsAdmin();
  cy.intercept("GET", "**/api/seminars?*").as("seminars");
});

const literatureRecordId = 1787272;
const titleSelector = '[data-testid="literature-detail-title"]';

describe("recordEditor - literatureRecord", () => {
  it("should enable to save modification and to revert to revision", () => {
    cy.intercept("PUT", "**/api/editor/literature/*/revisions/revert").as(
      "revert",
    );

    cy.visit(`/literature/${literatureRecordId}`);
    cy.get(titleSelector).invoke("text").as("originalTitle");

    cy.wait("@seminars");
    cy.editRecord(literatureRecordId);
    cy.url().should(
      "include",
      `/editor/record/literature/${literatureRecordId}`,
    );

    cy.editLiteratureTitle(0, " updated");
    cy.addAuthor("E2ETest, Author");

    cy.contains("button", "Save").click();
    cy.url().should("not.include", "editor");
    cy.get(titleSelector).should("contain", "updated");
    cy.contains("E2ETest").should("exist");

    cy.wait("@seminars");
    cy.editRecord(literatureRecordId);
    cy.revertToPreviousRevision("@revert");

    cy.visit(`/literature/${literatureRecordId}`);
    cy.get(titleSelector).should("not.contain", "updated");
    cy.contains("E2ETest").should("not.exist");
    cy.get("@originalTitle").then((originalTitle) => {
      cy.get(titleSelector).should("contain", originalTitle.trim());
    });
  });

  it("should not save and should stay in the editor when the record is invalid", () => {
    cy.visit(`/literature/${literatureRecordId}`);
    cy.get(titleSelector).should("exist");
    cy.wait("@seminars");
    cy.editRecord(literatureRecordId);

    cy.clearLiteratureTitle(0);
    cy.contains("button", "Save").click();

    cy.url().should("include", "/editor/record/literature");
    cy.contains("1 error").should("be.visible");
    cy.contains("must have required property 'title'").should("be.visible");

    cy.visit(`/literature/${literatureRecordId}`);
    cy.get(titleSelector).should("not.be.empty");
  });
});
