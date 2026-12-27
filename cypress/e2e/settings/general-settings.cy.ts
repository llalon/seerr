describe('General Settings', () => {
  beforeEach(() => {
    cy.loginAsAdmin();
  });

  // A mid-test failure skips the in-test revert, leaving the restart modal up for every later spec.
  afterEach(() => {
    cy.request('POST', '/api/v1/settings/network', { trustProxy: false });
  });

  it('opens the settings page from the home page', () => {
    cy.visit('/');

    cy.get('[data-testid=sidebar-toggle]').click();
    cy.get('[data-testid=sidebar-menu-settings-mobile]').click();

    cy.get('.heading').should('contain', 'General Settings');
  });

  it('uploads the application logo only after saving general settings', () => {
    const mainSettings = '/api/v1/settings/main';
    cy.intercept('POST', mainSettings).as('saveSettings');
    cy.intercept(
      { method: 'POST', url: mainSettings, times: 1 },
      { statusCode: 500 }
    ).as('failedSave');
    cy.intercept('POST', '/api/v1/settings/application-logo', {
      statusCode: 204,
    }).as('uploadLogo');

    cy.visit('/settings/main');
    cy.get('#applicationLogo').selectFile('public/favicon-32x32.png', {
      force: true,
    });
    cy.get('img[alt="Application logo preview"]')
      .should('have.attr', 'src')
      .and('match', /^blob:/);
    cy.get('@uploadLogo.all').should('have.length', 0);

    cy.contains('button', 'Save Changes').click();
    cy.wait('@failedSave');
    cy.contains('Something went wrong while saving settings.').should(
      'be.visible'
    );
    cy.get('@uploadLogo.all').should('have.length', 0);

    cy.contains('button', 'Save Changes').click();
    cy.wait('@saveSettings').its('response.statusCode').should('eq', 200);
    cy.wait('@uploadLogo').its('response.statusCode').should('eq', 204);
    cy.contains('Settings saved successfully!').should('be.visible');
  });

  it('modifies setting that requires restart', () => {
    cy.visit('/settings/network');

    cy.get('#trustProxy').click();
    cy.get('[data-testid=settings-network-form]').submit();
    cy.get('[data-testid=modal-title]').should(
      'contain',
      'Server Restart Required'
    );

    cy.get('[data-testid=modal-ok-button]').click();
    cy.get('[data-testid=modal-title]').should('not.exist');

    cy.get('[type=checkbox]#trustProxy').click();
    cy.get('[data-testid=settings-network-form]').submit();
    cy.get('[data-testid=modal-title]').should('not.exist');
  });
});
