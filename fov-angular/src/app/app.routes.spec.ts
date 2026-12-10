import { Type } from '@angular/core';
import { routes } from './app.routes';
import { HomeComponent } from './pages/home/home.component';
import { DiscoverComponent } from './pages/discover/discover.component';
import { FollowedComponent } from './pages/followed/followed.component';
import { ProfileComponent } from './pages/profile/profile.component';
import { PersonalSettingsComponent } from './pages/profile/personal-settings/personal-settings.component';
import { PublicProfileComponent } from './pages/profile/public-profile/public-profile.component';
import { LoginComponent } from './pages/login/login.component';
import { RegisterComponent } from './pages/register/register.component';
import { StreamComponent } from './pages/stream/stream.component';
import { HowDoesItWorkComponent } from './pages/how-does-it-work/how-does-it-work.component';
import { StreamConfigComponent } from './pages/stream-config/stream-config.component';

/**
 * Guards against the route-ordering bug where the dynamic `:username` profile
 * route shadowed single-segment static routes such as `/login`.
 */
describe('app routes', () => {
  const paths = routes.map((route) => route.path);

  it('declares the :username route after every static route', () => {
    const usernameIndex = paths.indexOf(':username');
    expect(usernameIndex).toBeGreaterThan(-1);

    const routesAfterUsername = routes
      .slice(usernameIndex + 1)
      .filter((route) => route.path !== '**')
      .map((route) => route.path);

    expect(routesAfterUsername).toEqual([]);
  });

  it('keeps single-segment static routes before :username', () => {
    const usernameIndex = paths.indexOf(':username');

    for (const path of [
      'login',
      'register',
      'profile',
      'discover',
      'followed',
      'how-does-it-work',
    ]) {
      const index = paths.indexOf(path);
      expect(index).toBeGreaterThan(-1);
      expect(index).toBeLessThan(usernameIndex);
    }
  });

  it('redirects unknown paths to the home page', () => {
    const wildcard = routes.find((r) => r.path === '**');
    expect(wildcard).toBeTruthy();
    expect(wildcard!.redirectTo).toBe('');
  });

  it('declares the ** wildcard route last', () => {
    expect(paths.indexOf('**')).toBe(paths.length - 1);
    expect(paths.filter((path) => path === '**').length).toBe(1);
  });

  it('protects dashboard/stream with authGuard', () => {
    const dashboardRoute = routes.find((r) => r.path === 'dashboard/stream');
    expect(dashboardRoute).toBeTruthy();
    expect(dashboardRoute!.canActivate).toBeDefined();
    expect(dashboardRoute!.canActivate!.length).toBeGreaterThan(0);
  });

  it('sets a title on the how-does-it-work route', () => {
    const route = routes.find((r) => r.path === 'how-does-it-work');
    expect(route).toBeTruthy();
    expect(route!.title).toBe('Comment ça marche ?');
  });

  it('sets a title on the dashboard/stream route', () => {
    const route = routes.find((r) => r.path === 'dashboard/stream');
    expect(route).toBeTruthy();
    expect(route!.title).toBe('Configuration du stream');
  });

  it('contains all expected page routes', () => {
    const expectedPaths = [
      '',
      'discover',
      'discover/:name',
      'followed',
      'profile',
      'profile/personal_settings',
      'login',
      'register',
      'stream/:streamId',
      'how-does-it-work',
      'dashboard/stream',
      ':username',
      '**',
    ];
    for (const p of expectedPaths) {
      expect(paths).toContain(p);
    }
  });

  it('lazy loads the right page component for every route', async () => {
    const expected: Record<string, Type<unknown>> = {
      '': HomeComponent,
      discover: DiscoverComponent,
      'discover/:name': DiscoverComponent,
      followed: FollowedComponent,
      profile: ProfileComponent,
      'profile/personal_settings': PersonalSettingsComponent,
      login: LoginComponent,
      register: RegisterComponent,
      'stream/:streamId': StreamComponent,
      'how-does-it-work': HowDoesItWorkComponent,
      'dashboard/stream': StreamConfigComponent,
      ':username': PublicProfileComponent,
    };

    const pageRoutes = routes.filter((route) => route.path !== '**');
    expect(pageRoutes.map((route) => route.path)).toEqual(Object.keys(expected));

    for (const route of pageRoutes) {
      expect(route.loadComponent).withContext(route.path!).toBeDefined();
      expect(await route.loadComponent!()).withContext(route.path!).toBe(expected[route.path!]);
    }
  });
});
