import './arrivalPopup.css';

/** A short arrival toast. It never takes focus or interrupts pointer-locked walking. */
export function createArrivalPopup() {
  const panel=document.createElement('div');
  panel.id='arrival-popup';panel.className='ap-toast';panel.hidden=true;
  panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');panel.setAttribute('aria-atomic','true');
  panel.innerHTML=`<span class="ap-icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="m5 12 4 4L19 6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div class="ap-copy"><strong class="ap-title">Destination reached</strong><span class="ap-detail"></span></div>`;
  document.body.appendChild(panel);
  let expiry=null,removal=null;
  const clearTimers=()=>{clearTimeout(expiry);clearTimeout(removal);expiry=null;removal=null;};
  function hide({immediate=false}={}) {
    clearTimers();panel.classList.remove('is-visible');
    if(immediate) panel.hidden=true;
    else removal=setTimeout(()=>{panel.hidden=true;removal=null;},180);
  }
  return {
    show(destinationName) {
      clearTimers();
      panel.querySelector('.ap-detail').textContent=typeof destinationName==='string'&&destinationName.trim()
        ? `You’ve reached ${destinationName}.` : 'You’ve reached the end of your route.';
      panel.hidden=false;panel.classList.remove('is-visible');
      void panel.offsetWidth;
      panel.classList.add('is-visible');expiry=setTimeout(()=>hide(),3000);
    },
    hide,
    destroy(){clearTimers();panel.remove();},
  };
}
