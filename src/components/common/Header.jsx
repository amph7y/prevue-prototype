import React, { useState, useEffect, useRef } from 'react';
import { DownloadIcon } from './Icons.jsx';
import { useGlobalDownload } from '../../contexts/GlobalDownloadContext.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { SHOW_PRICING } from '../../config/features.js';
import RedeemPromoModal from '../promo/RedeemPromoModal.jsx';
import { formatPremiumDate } from '../../utils/pendingPromo.js';

function Header({
  title = "",
  showNav = false,

  // ✅ new props for landing nav
  navItems = [
    { id: 'hero', label: 'Home' },
    { id: 'how-it-works', label: 'How It Works'},
    { id: 'features', label: 'Features'},
    { id: 'pricing', label: 'Pricing' },
    { id: 'contact', label: 'Contact' },
  ],
  activeSection = 'hero',
  onNavItemClick = null,

  // existing props
  onBackButtonClicked,
  backButtonText = null,
  showDownloadButton = false,
  onLogoClick = null,
  actionButton = null,
  onGoToAdmin = null,
  onLogin = null,
  // Extra links for the phone menu (shown with the section links when showNav is on)
  menuActions = [],
}) {
  const { downloads, setIsOpen } = useGlobalDownload();
  const { user, logout, isPremium, premiumUntil } = useAuth();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showRedeem, setShowRedeem] = useState(false);
  const [showPhoneMenu, setShowPhoneMenu] = useState(false);
  const premiumLabel = premiumUntil
    ? `Premium · until ${premiumUntil.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
    : 'Premium';
  const userMenuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target)) {
        setShowUserMenu(false);
      }
    };

    if (showUserMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showUserMenu]);

  const handleNavClick = (id) => {
    setShowPhoneMenu(false);
    if (typeof onNavItemClick === 'function') onNavItemClick(id);
  };
  const visibleNavItems = navItems.filter((item) => SHOW_PRICING || item.id !== 'pricing');

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-gray-200 shadow-sm">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="h-16 flex items-center justify-between gap-3">

          {/* Left: Logo */}
          <div className="flex items-center gap-3 min-w-0 shrink-0">
            {onLogoClick ? (
              <button
                onClick={onLogoClick}
                className="flex items-center hover:opacity-80 transition-opacity"
              >
                <img src="/revue-logo.png" alt="ReVue" className="h-8 w-auto" />
              </button>
            ) : (
              <img src="/revue-logo.png" alt="ReVue" className="h-8 w-auto" />
            )}

            {/* Optional page name, set apart from the logo by a thin line */}
            {title && (
              <span className="hidden sm:flex items-center gap-3 text-sm font-medium text-gray-500">
                <span aria-hidden="true" className="h-6 w-px bg-gray-300" />
                {title}
              </span>
            )}
          </div>

          {/* Center: Nav */}
          {showNav && (
            <nav className="hidden md:flex items-center justify-center gap-7 flex-1">
              {visibleNavItems.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNavClick(item.id)}
                    className={`text-sm font-medium transition-colors ${
                      isActive ? 'text-main-ink' : 'text-gray-600 hover:text-main'
                    }`}
                  >
                    <span className="relative">
                      {item.label}
                      {isActive && (
                        <span className="absolute -bottom-2 left-0 right-0 h-[2px] bg-main rounded-full" />
                      )}
                    </span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Right: Actions + User */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 justify-end">

            {/* Download Center */}
            {showDownloadButton && downloads && downloads.length > 0 && (
              <button
                onClick={() => setIsOpen(true)}
                className="hidden sm:inline-flex items-center px-3 py-2 text-sm font-semibold rounded-md text-ink bg-main hover:bg-main-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-main"
              >
                <DownloadIcon className="h-4 w-4 mr-2" />
                Downloads ({downloads.filter(d => d.status === 'completed' || d.status === 'partial').length})
              </button>
            )}

            {/* Back Button */}
            {onBackButtonClicked && (
              <button
                onClick={onBackButtonClicked}
                className="text-gray-500 hover:text-gray-700 px-2 sm:px-3 py-2 rounded-md text-sm font-medium whitespace-nowrap"
              >
                {backButtonText || 'Back'}
              </button>
            )}

            {/* Action Button (Join waitlist / admin etc) */}
            {actionButton && <div className="flex items-center">{actionButton}</div>}

            {/* Login Button (guests only) */}
            {onLogin && !user && (
              <button
                onClick={onLogin}
                className="inline-flex items-center whitespace-nowrap rounded-md bg-main px-3 sm:px-4 py-2 text-sm font-semibold text-ink shadow-sm hover:bg-main-dark"
              >
                Login
              </button>
            )}

            {/* Phone menu button (section links) */}
            {showNav && (
              <button
                type="button"
                onClick={() => setShowPhoneMenu((open) => !open)}
                aria-expanded={showPhoneMenu}
                aria-controls="phone-menu"
                aria-label={showPhoneMenu ? 'Close menu' : 'Open menu'}
                className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-md text-gray-700 hover:bg-gray-100"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  {showPhoneMenu
                    ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />}
                </svg>
              </button>
            )}

            {/* User Menu */}
            {user && (
              <div className="relative" ref={userMenuRef}>
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="flex items-center gap-2 text-gray-700 hover:text-gray-900 focus:outline-none rounded-md px-2 py-1"
                >
                  {user.photoURL ? (
                    <img className="h-8 w-8 rounded-full" src={user.photoURL} alt={user.displayName || 'User'} />
                  ) : (
                    <div className="h-8 w-8 rounded-full bg-main flex items-center justify-center">
                      <span className="text-ink text-sm font-semibold">
                        {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                      </span>
                    </div>
                  )}

                  <span className="hidden lg:inline text-sm font-medium max-w-36 truncate">
                    {user.displayName || user.email || 'User'}
                  </span>
                  {isPremium && (
                    <span className="hidden md:inline-flex items-center rounded-full bg-main/15 px-2 py-0.5 text-xs font-semibold text-main-dark whitespace-nowrap">
                      {premiumLabel}
                    </span>
                  )}

                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {showUserMenu && (
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-md shadow-lg ring-1 ring-black ring-opacity-5 z-50">
                    <div className="py-1">
                      <div className="px-4 py-2 text-sm text-gray-500 border-b border-gray-100">
                        <div className="font-medium">Signed in as</div>
                        <div className="truncate text-gray-700" title={user.email}>
                          {user.email}
                        </div>
                        <div className="mt-1 text-xs">
                          {isPremium
                            ? (premiumUntil ? `Premium until ${formatPremiumDate(premiumUntil)}` : 'Premium')
                            : 'Free plan'}
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          setShowRedeem(true);
                          setShowUserMenu(false);
                        }}
                        className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                      >
                        <svg className="h-4 w-4 mr-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                        </svg>
                        Redeem a promo code
                      </button>

                      {onGoToAdmin && (
                        <button
                          onClick={() => {
                            onGoToAdmin();
                            setShowUserMenu(false);
                          }}
                          className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                        >
                          <svg className="h-4 w-4 mr-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          </svg>
                          Admin Dashboard
                        </button>
                      )}

                      <button
                        onClick={() => {
                          logout();
                          setShowUserMenu(false);
                        }}
                        className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                      >
                        <svg className="h-4 w-4 mr-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                        </svg>
                        Sign Out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      </div>

      {/* Phone menu */}
      {showNav && showPhoneMenu && (
        <nav id="phone-menu" className="md:hidden border-t border-gray-200 bg-white px-4 py-2 shadow-md">
          {visibleNavItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`block w-full rounded-md px-3 py-3 text-left text-base font-medium ${activeSection === item.id ? 'text-main-ink bg-gray-50' : 'text-gray-700 hover:bg-gray-50'}`}
            >
              {item.label}
            </button>
          ))}
          {menuActions.length > 0 && <div className="my-2 border-t border-gray-100" />}
          {menuActions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => { setShowPhoneMenu(false); action.onClick(); }}
              className="block w-full rounded-md px-3 py-3 text-left text-base font-medium text-gray-700 hover:bg-gray-50"
            >
              {action.label}
            </button>
          ))}
        </nav>
      )}
      {showRedeem && <RedeemPromoModal onClose={() => setShowRedeem(false)} />}
    </header>
  );
}

export default Header;
