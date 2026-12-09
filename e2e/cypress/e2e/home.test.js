describe("Home Page", () => {
  it("scrolls to How to Search section on button click", () => {
    cy.on("uncaught:exception", () => {
      return false;
    });
    cy.registerRoute();
    cy.visit("/");
    cy.waitForRoute();

    cy.get('[data-testid="scroll-button"]').click();
    cy.get('[data-testid="how-to-search"]').should("be.visible");
  });
});

describe("News and Updates", () => {
  if (Cypress.browser.isHeadless) {
    it("renders 3 latest blog posts", () => {
      cy.on("uncaught:exception", () => {
        return false;
      });
      cy.intercept("GET", "https://blog.inspirehep.net/wp-json/wp/v2/posts*").as(
        "blogPosts",
      );
      cy.registerRoute();
      cy.visit("/");
      cy.waitForRoute();
      cy.wait("@blogPosts", { timeout: 30000 })
        .its("response.statusCode")
        .should("equal", 200);
      cy.waitForLoading();

      cy.get('[data-testid="news-post"]').as("newsAndUpdates");
      cy.get("@newsAndUpdates").should("have.length", 3);
    });
  }
});
