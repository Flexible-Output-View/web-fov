import { Routes } from '@angular/router';
import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/home/home.component').then((m) => m.HomeComponent) },
  {
    path: 'discover',
    loadComponent: () => import('./pages/discover/discover.component').then((m) => m.DiscoverComponent),
  },
  {
    path: 'discover/:name',
    loadComponent: () => import('./pages/discover/discover.component').then((m) => m.DiscoverComponent),
  },
  {
    path: 'followed',
    loadComponent: () => import('./pages/followed/followed.component').then((m) => m.FollowedComponent),
  },
  { path: 'profile', loadComponent: () => import('./pages/profile/profile.component').then((m) => m.ProfileComponent) },
  {
    path: 'profile/personal_settings',
    loadComponent: () =>
      import('./pages/profile/personal-settings/personal-settings.component').then((m) => m.PersonalSettingsComponent),
  },
  { path: 'login', loadComponent: () => import('./pages/login/login.component').then((m) => m.LoginComponent) },
  {
    path: 'register',
    loadComponent: () => import('./pages/register/register.component').then((m) => m.RegisterComponent),
  },
  {
    path: 'stream/:streamId',
    loadComponent: () => import('./pages/stream/stream.component').then((m) => m.StreamComponent),
  },
  {
    path: 'how-does-it-work',
    loadComponent: () =>
      import('./pages/how-does-it-work/how-does-it-work.component').then((m) => m.HowDoesItWorkComponent),
    title: 'Comment ça marche ?',
  },
  {
    path: 'dashboard/stream',
    loadComponent: () => import('./pages/stream-config/stream-config.component').then((m) => m.StreamConfigComponent),
    canActivate: [authGuard],
    title: 'Configuration du stream',
  },
  {
    path: ':username',
    loadComponent: () =>
      import('./pages/profile/public-profile/public-profile.component').then((m) => m.PublicProfileComponent),
  },
  { path: '**', redirectTo: '' },
];
