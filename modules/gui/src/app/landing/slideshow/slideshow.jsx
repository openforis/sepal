import {useTheme} from '~/themeHooks'

import background1 from './background1.jpg'
import background1Light from './background1-light.jpg'
import background2 from './background2.jpg'
import background2Light from './background2-light.jpg'
import styles from './slideshow.module.css'

const BACKGROUNDS = {
    dark: [background1, background2],
    light: [background1Light, background2Light]
}

export const Slideshow = () => {
    const [image1, image2] = BACKGROUNDS[useTheme()]
    return (
        <div className={styles.slideshow}>
            <img src={image1} className={styles.image1} alt=''/>
            <img src={image2} className={styles.image2} alt=''/>
            <div className={styles.overlay}/>
        </div>
    )
}
