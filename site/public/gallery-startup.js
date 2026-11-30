{
  const form = document.querySelector('cartazes-gallery form[hidden][inert]');
  if (form) {
    setTimeout(() => {
      // Removing inert restores the native hidden state if startup failed.
      if (form.hidden) form.removeAttribute('inert');
    }, 3000);
  }
}
